window.__ModuleLoader__.load({
  id: "dsh-plan-usage-state",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useMemo = React.useMemo;
    var useRef = React.useRef;
    var useCallback = React.useCallback;
    var useSyncExternalStore = React.useSyncExternalStore;

    var DEFAULT_API_BASE = "/api/dsh-plan-usage-state";
    var API_BASE = resolveApiBase(typeof document === "undefined" ? undefined : document.baseURI);
    var DEFAULT_SETTINGS = {
      percentMode: "remaining",
      showCountdown: true,
      showAbsolute: true,
      refreshSeconds: 60
    };
    var REFRESH_CHOICES = [30, 60, 300, 600];
    var PROVIDER_META = {
      deepseek: { label: "DeepSeek", badge: "D" },
      ark: { label: "火山方舟 Agent Plan", badge: "方" },
      qwen: { label: "千问 Token Plan", badge: "千" }
    };
    var PRICING_SOURCE = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing";
    var EMPTY_OBJ = Object.freeze({});

    function resolveApiBase(baseUri) {
      if (typeof baseUri !== "string" || baseUri === "") return DEFAULT_API_BASE;
      var pathname;
      try {
        pathname = new URL(baseUri).pathname;
      } catch (e) {
        return DEFAULT_API_BASE;
      }
      if (!pathname.startsWith("/")) return DEFAULT_API_BASE;
      var dir = pathname.endsWith("/index.html") ? pathname.slice(0, -10) : pathname;
      var prefix = dir.endsWith("/") ? dir : dir + "/";
      return prefix === "/" ? DEFAULT_API_BASE : prefix + "api/dsh-plan-usage-state";
    }

    function classifyProvider(provider) {
      var p = String(provider == null ? "" : provider).toLowerCase();
      if (!p) return null;
      if (p.indexOf("qianwen") !== -1 || p.indexOf("qwen") !== -1 || p.indexOf("千问") !== -1) return "qwen";
      if (p.indexOf("deepseek") !== -1 || p.indexOf("深度求索") !== -1) return "deepseek";
      if (
        p.indexOf("volc") !== -1 ||
        p.indexOf("ark") !== -1 ||
        p.indexOf("doubao") !== -1 ||
        p.indexOf("agent-plan") !== -1 ||
        p.indexOf("agentplan") !== -1 ||
        p.indexOf("bytedance") !== -1 ||
        p.indexOf("方舟") !== -1
      ) {
        return "ark";
      }
      return null;
    }

    function useObservable(store, fallback) {
      var subscribe = useCallback(
        function (listener) {
          try {
            if (store && typeof store.subscribe === "function") {
              var dispose = store.subscribe(listener);
              return typeof dispose === "function" ? dispose : function () {};
            }
          } catch (e) {
            // ignore broken stores
          }
          return function () {};
        },
        [store]
      );
      var getSnapshot = useCallback(
        function () {
          try {
            if (store && typeof store.getSnapshot === "function") {
              var value = store.getSnapshot();
              return value === undefined ? fallback : value;
            }
          } catch (e) {
            // ignore read failures
          }
          return fallback;
        },
        [store, fallback]
      );
      return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    }

    function findActiveSessionId(state) {
      if (!state || typeof state !== "object") return null;
      var byId = state.byId && typeof state.byId === "object" ? state.byId : {};
      var activeId = null;
      var best = 0;
      var ids = Object.keys(byId);
      for (var i = 0; i < ids.length; i += 1) {
        var summary = byId[ids[i]];
        var main = summary && summary.retainedBy ? summary.retainedBy.mainView : undefined;
        var rank = typeof main === "number" ? main : main ? 1 : 0;
        if (rank > best) {
          best = rank;
          activeId = ids[i];
        }
      }
      if (activeId) return activeId;
      if (typeof state.currentSessionId === "string" && state.currentSessionId) return state.currentSessionId;
      if (typeof state.activeSessionId === "string" && state.activeSessionId) return state.activeSessionId;
      return null;
    }

    function selectionOf(state, sessionId) {
      if (!state || !sessionId || typeof state !== "object") return null;
      var projections = state.projectionsBySession;
      if (!projections || typeof projections !== "object") return null;
      var entry = projections[sessionId];
      var values = entry ? entry.values || entry : undefined;
      var selection = values ? values.modelSelection : undefined;
      if (!selection) return null;
      if (selection.val && typeof selection.val === "object") selection = selection.val;
      return selection.next || selection.lastUsed || null;
    }

    function deriveProvider(state, catalogState) {
      var activeId = findActiveSessionId(state);
      if (!activeId) return { rawProvider: null, kind: null, modelName: null, activeId: null };
      var model = selectionOf(state, activeId);
      if (!model) {
        var catValue = catalogState ? catalogState.value || catalogState : null;
        var def = catValue ? catValue.default || catValue.defaultModel || catValue.defaultSelection : null;
        if (def && typeof def === "object" && def.provider) model = def;
      }
      var rawProvider = model && typeof model.provider === "string" ? model.provider : null;
      return {
        rawProvider: rawProvider,
        kind: classifyProvider(rawProvider),
        modelName: model && typeof model.model === "string" ? model.model : null,
        activeId: activeId
      };
    }

    function requestJson(url, options) {
      var init = Object.assign({ cache: "no-store", headers: { Accept: "application/json" } }, options || {});
      return fetch(url, init)
        .then(function (response) {
          return response
            .json()
            .catch(function () {
              return null;
            })
            .then(function (payload) {
              if (!payload || typeof payload !== "object") {
                throw new Error("本地服务返回异常（HTTP " + response.status + "）");
              }
              return payload;
            });
        })
        .catch(function (error) {
          if (error && error.name === "AbortError") throw error;
          if (error && typeof error.message === "string" && error.message.indexOf("本地服务") === 0) throw error;
          throw new Error("无法连接 DSH 本地服务，请确认插件宿主已加载");
        });
    }

    /* ------------------------------------------------------------ formatting */

    function formatNumber(value, digits) {
      var n = Number(value);
      if (!isFinite(n)) return "—";
      try {
        return n.toLocaleString("zh-CN", { maximumFractionDigits: digits == null ? 2 : digits });
      } catch (e) {
        return String(n);
      }
    }

    function formatPct(value) {
      var n = Number(value);
      if (!isFinite(n)) return "—";
      var abs = Math.abs(n);
      var digits = abs >= 10 || abs === 0 ? 1 : abs >= 1 ? 1 : 2;
      var text = n.toFixed(digits);
      if (text.indexOf(".") !== -1) text = text.replace(/0+$/, "").replace(/\.$/, "");
      return text + "%";
    }

    function clampPct(value) {
      var n = Number(value);
      if (!isFinite(n)) return 0;
      return Math.max(0, Math.min(100, n));
    }

    function normalizeSettings(value) {
      var source = value && typeof value === "object" ? value : {};
      return {
        percentMode: source.percentMode === "used" ? "used" : "remaining",
        showCountdown: typeof source.showCountdown === "boolean" ? source.showCountdown : true,
        showAbsolute: typeof source.showAbsolute === "boolean" ? source.showAbsolute : true,
        refreshSeconds: REFRESH_CHOICES.indexOf(source.refreshSeconds) !== -1 ? source.refreshSeconds : 60
      };
    }

    function percentModeLabel(mode) {
      return mode === "used" ? "已用" : "剩";
    }

    function displayPct(period, mode) {
      return mode === "used" ? period.usedPct : period.remainingPct;
    }

    function currencySymbol(currency) {
      var c = String(currency == null ? "" : currency).toUpperCase();
      if (c === "CNY" || c === "RMB") return "¥";
      if (c === "USD") return "$";
      if (c === "EUR") return "€";
      if (c === "HKD") return "HK$";
      return c ? c + " " : "";
    }

    function formatMoney(amount, currency) {
      var n = Number(amount);
      if (!isFinite(n)) return "—";
      return currencySymbol(currency) + n.toFixed(2);
    }

    function formatCredits(value) {
      var n = Number(value);
      if (!isFinite(n)) return "—";
      return formatNumber(Math.round(n * 100) / 100, 2);
    }

    function pad2(n) {
      return n < 10 ? "0" + n : String(n);
    }

    function absoluteTime(iso, now) {
      if (typeof iso !== "string" || !iso) return null;
      var time = Date.parse(iso);
      if (!isFinite(time)) return null;
      var date = new Date(time);
      var nowDate = new Date(now);
      var hhmm = pad2(date.getHours()) + ":" + pad2(date.getMinutes());
      var sameYear = date.getFullYear() === nowDate.getFullYear();
      var sameDay = sameYear && date.getMonth() === nowDate.getMonth() && date.getDate() === nowDate.getDate();
      if (sameDay) return "今天 " + hhmm;
      if (sameYear) return pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()) + " " + hhmm;
      return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()) + " " + hhmm;
    }

    function formatCountdown(iso, now, mode) {
      if (typeof iso !== "string" || !iso) return null;
      var time = Date.parse(iso);
      if (!isFinite(time)) return null;
      var diff = time - now;
      if (diff <= 0) return "即将重置";
      var totalMinutes = Math.floor(diff / 60000);
      if (totalMinutes <= 0) return "不足 1 分钟";
      var days = Math.floor(totalMinutes / 1440);
      var hours = Math.floor((totalMinutes % 1440) / 60);
      var minutes = totalMinutes % 60;
      if (mode === "hm") {
        if (days > 0) return days + "天" + (hours > 0 ? hours + "小时" : "");
        if (hours > 0) return hours + "小时" + (minutes > 0 ? minutes + "分" : "");
        return Math.max(1, minutes) + "分钟";
      }
      if (days > 0) return days + "天" + hours + "小时";
      if (hours > 0) return hours + "小时" + (minutes > 0 ? minutes + "分" : "");
      return Math.max(1, minutes) + "分钟";
    }

    function countdownMode(period) {
      return period && period.key === "5h" ? "hm" : "dh";
    }

    function resetWord(period) {
      return period && period.resetKind === "expiry" ? "到期" : "重置";
    }

    function editionLabel(edition) {
      if (edition === "personal" || edition === "individual") return "个人版";
      if (edition === "enterprise") return "企业版";
      if (edition === "team") return "团队版";
      return edition ? String(edition) : "";
    }

    function providerMetaParts(kind, data) {
      var parts = [];
      if (kind === "ark") {
        var ed = editionLabel(data.edition);
        if (ed) parts.push(ed);
        if (data.tier) parts.push("档位 " + String(data.tier));
      } else if (kind === "qwen") {
        if (data.planName) parts.push(String(data.planName));
        var ed2 = editionLabel(data.edition);
        if (ed2) parts.push(ed2);
      }
      return parts;
    }

    /* ------------------------------------------------------- sidebar entry UI */

    function periodMetrics(period, now, index, settings) {
      var countdown = settings.showCountdown ? formatCountdown(period.resetAt, now, countdownMode(period)) : null;
      var pct = displayPct(period, settings.percentMode);
      return h(
        "span",
        { key: (period.key || "period") + "-" + index, className: "pvb-win" },
        h(
          "span",
          { className: "pvb-win-left" },
          h("span", { className: "pvb-win-name" }, String(period.label || period.key || "用量")),
          h("span", { className: "pvb-win-pct" }, percentModeLabel(settings.percentMode) + " " + formatPct(pct))
        ),
        h(
          "span",
          { className: "pvb-win-bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(clampPct(pct)), "aria-label": String(period.label || period.key || "用量") + " " + percentModeLabel(settings.percentMode) + "百分比" },
          h("span", { className: "pvb-win-bar-fill", style: { width: clampPct(pct) + "%" } })
        ),
        countdown
          ? h(
              "span",
              { className: "pvb-win-right" },
              h("span", { className: "pvb-win-cd-label" }, "距" + resetWord(period)),
              " ",
              h("span", { className: "pvb-win-cd-val" }, countdown)
            )
          : null
      );
    }

    function EntryMetrics(props) {
      var kind = props.kind;
      var payload = props.payload;
      var error = props.error;
      var loading = props.loading;
      var now = props.now;
      var data = payload && payload.data ? payload.data : null;
      var settings = props.settings || DEFAULT_SETTINGS;

      if (!data) {
        if (error) {
          return h(
            "span",
            { className: "pvb-entry-error" },
            h("span", { className: "pvb-err-text" }, "查询失败"),
            h("span", { className: "pvb-muted" }, " · 点击查看原因")
          );
        }
        return h("span", { className: "pvb-entry-loading" }, loading ? "查询中…" : "暂无数据");
      }

      if (kind === "deepseek") {
        var wallets = Array.isArray(data.wallets) ? data.wallets : null;
        if (!wallets) {
          return h(
            "span",
            { className: "pvb-entry-error" },
            h("span", { className: "pvb-err-text" }, "余额暂不可用"),
            h("span", { className: "pvb-muted" }, " · 点击查看原因")
          );
        }
        if (wallets.length === 0) return h("span", { className: "pvb-muted" }, "暂无余额");
        return h(
          React.Fragment,
          null,
          wallets.map(function (w, index) {
            return h(
              "span",
              { className: "pvb-ds-line", key: "wallet-" + index },
              h(
                "span",
                { className: "pvb-ds-main" },
                h("span", { className: "pvb-muted" }, "余额 "),
                h("span", { className: "pvb-strong" }, formatMoney(w.total, w.currency))
              )
            );
          })
        );
      }

      var periods = Array.isArray(data.periods) ? data.periods : [];
      if (periods.length === 0) return h("span", { className: "pvb-muted" }, "暂无用量周期");
      return h(
        React.Fragment,
        null,
        periods.map(function (period, index) {
          return periodMetrics(period, now, index, settings);
        })
      );
    }

    function entryTitle(kind, payload, error, now, settings) {
      var meta = PROVIDER_META[kind];
      var data = payload && payload.data ? payload.data : null;
      settings = settings || DEFAULT_SETTINGS;
      if (!data) return meta.label + "：" + (error ? "查询失败（" + error + "）" : "正在查询…");
      var bits = [];
      if (kind === "deepseek") {
        var wallets = Array.isArray(data.wallets) ? data.wallets : null;
        if (wallets && wallets.length > 0) {
          bits.push("余额 " + wallets.map(function (w) { return formatMoney(w.total, w.currency); }).join(" / "));
        } else {
          bits.push("余额暂不可用");
        }
      } else {
        var periods = Array.isArray(data.periods) ? data.periods : [];
        periods.forEach(function (period) {
          var cd = settings.showCountdown ? formatCountdown(period.resetAt, now, countdownMode(period)) : null;
          var pct = displayPct(period, settings.percentMode);
          bits.push(
            String(period.label || period.key || "用量") + " " + percentModeLabel(settings.percentMode) + " " + formatPct(pct) +
              (cd ? "（距" + resetWord(period) + " " + cd + "）" : "")
          );
        });
      }
      return meta.label + "：" + bits.join(" · ") + (error ? "（刷新失败）" : "");
    }

    /* ----------------------------------------------------------------- icons */

    function RefreshIcon(props) {
      return h(
        "svg",
        { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", className: props.spinning ? "pvb-spin" : undefined },
        h("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }),
        h("polyline", { points: "21 3 21 9 15 9" })
      );
    }

    function ChevronIcon(props) {
      return h(
        "svg",
        { width: 11, height: 11, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", style: { transform: props.up ? "rotate(180deg)" : "none", transition: "transform 120ms ease" } },
        h("polyline", { points: "6 9 12 15 18 9" })
      );
    }

    /* --------------------------------------------------------------- details */

    function ProgressBar(props) {
      var pct = clampPct(props.percent);
      var danger = props.mode === "used" ? pct >= 90 : pct <= 10;
      var warn = props.mode === "used" ? pct >= 75 : pct <= 25;
      var tone = danger ? " pvb-progress-danger" : warn ? " pvb-progress-warn" : "";
      return h(
        "div",
        { className: "pvb-progress", role: "progressbar", "aria-label": (props.mode === "used" ? "已用" : "剩余") + "比例", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(pct) },
        h("div", { className: "pvb-progress-fill" + tone, style: { width: Math.max(pct > 0 ? 2 : 0, pct) + "%" } })
      );
    }

    function PriceTable(props) {
      var models = props.models || [];
      var currentModel = props.currentModel || null;
      if (models.length === 0) return h("div", { className: "pvb-empty" }, "暂无定价数据");
      var rows = [];
      models.forEach(function (model, modelIndex) {
        var matched = currentModel && (currentModel === model.name || currentModel.indexOf(model.name) === 0);
        [
          ["cacheHit", "输入 · 缓存命中"],
          ["cacheMiss", "输入 · 缓存未命中"],
          ["output", "输出"]
        ].forEach(function (pair, rowIndex) {
          var price = model.prices[pair[0]];
          rows.push(
            h(
              "tr",
              { key: model.name + "-" + pair[0], className: matched ? "pvb-price-current" : undefined },
              rowIndex === 0
                ? h(
                    "td",
                    { rowSpan: 3, className: "pvb-price-model" },
                    h("div", { className: "pvb-price-model-name" }, model.name),
                    model.version ? h("div", { className: "pvb-price-model-version" }, model.version) : null,
                    matched ? h("div", { className: "pvb-price-current-tag" }, "当前会话模型") : null
                  )
                : null,
              h("td", null, pair[1]),
              h("td", { className: "pvb-price-num" }, String(price.offPeak)),
              h("td", { className: "pvb-price-num" }, String(price.peak))
            )
          );
        });
      });
      return h(
        "table",
        { className: "pvb-price-table" },
        h("thead", null,
          h("tr", null,
            h("th", null, "模型"),
            h("th", null, "计价项"),
            h("th", { className: "pvb-price-num" }, "空闲时段"),
            h("th", { className: "pvb-price-num" }, "高峰时段")
          )
        ),
        h("tbody", null, rows)
      );
    }

    function DeepSeekDetail(props) {
      var data = props.data;
      var now = props.now;
      var settings = props.settings || DEFAULT_SETTINGS;
      var wallets = Array.isArray(data.wallets) ? data.wallets : null;
      var children = [];

      if (!wallets) {
        children.push(
          h("div", { className: "pvb-empty", key: "nowallet" }, data.balanceError ? "余额暂不可用：" + data.balanceError : "余额暂不可用")
        );
      } else if (wallets.length === 0) {
        children.push(h("div", { className: "pvb-empty", key: "empty" }, "DSH 返回的钱包列表为空"));
      } else {
        wallets.forEach(function (wallet, index) {
          children.push(
            h(
              "div",
              { className: "pvb-balance", key: "wallet-" + index },
              h("div", { className: "pvb-balance-label" }, "账户余额"),
              h("div", { className: "pvb-balance-main" }, formatMoney(wallet.total, wallet.currency)),
              h(
                "div",
                { className: "pvb-balance-sub" },
                h("span", { className: "pvb-chip" }, String(wallet.currency || "余额"))
              )
            )
          );
        });
      }

      var pricing = data.pricing || null;
      children.push(h("div", { className: "pvb-section-title", key: "pricing-title" }, "官方定价（元 / 百万 tokens）"));
      if (pricing && pricing.stale) {
        children.push(h("div", { className: "pvb-warnline", key: "pricing-stale" }, "定价刷新失败" + (pricing.error ? "：" + pricing.error : "") + "，以下为上次成功获取的价格。"));
      } else if (pricing && pricing.ok === false) {
        children.push(h("div", { className: "pvb-warnline", key: "pricing-err" }, "定价暂不可用" + (pricing.error ? "：" + pricing.error : "") + "，余额查询不受影响。"));
      }
      if (pricing && Array.isArray(pricing.models) && pricing.models.length > 0) {
        children.push(h(PriceTable, { key: "pricing-table", models: pricing.models, currentModel: props.modelName || null }));
        children.push(
          h(
            "div",
            { className: "pvb-note", key: "pricing-note" },
            pricing.error ? "上次成功更新：" + (pricing.fetchedAt ? new Date(pricing.fetchedAt).toLocaleString("zh-CN", { hour12: false }) : "—") + "。" : "",
            "数据来自 ",
            h("a", { className: "pvb-link", href: pricing.source || PRICING_SOURCE, target: "_blank", rel: "noreferrer" }, "DeepSeek 官方定价页"),
            "。"
          )
        );
      } else {
        children.push(h("div", { className: "pvb-note", key: "pricing-link" },
          "可前往 ",
          h("a", { className: "pvb-link", href: pricing && pricing.source ? pricing.source : PRICING_SOURCE, target: "_blank", rel: "noreferrer" }, "DeepSeek 官方定价页"),
          " 查看。"
        ));
      }
      children.push(h("div", { className: "pvb-note", key: "src" }, "余额数据来源：DSH 内置 DeepSeek 账号服务（使用当前登录态，无需配置 API Key）。"));
      return h(React.Fragment, null, children);
    }

    function PeriodsDetail(props) {
      var kind = props.kind;
      var data = props.data;
      var now = props.now;
      var settings = props.settings || DEFAULT_SETTINGS;
      var periods = Array.isArray(data.periods) ? data.periods : [];
      var metaParts = providerMetaParts(kind, data);
      var children = [];
      if (metaParts.length > 0) children.push(h("div", { className: "pvb-metarow", key: "meta" }, metaParts.join(" · ")));
      if (kind === "qwen" && data.autoRenew === false) {
        children.push(h("div", { className: "pvb-note", key: "autorenew" }, "自动续费未开启；到期后不会自动续订。"));
      }
      if (periods.length === 0) children.push(h("div", { className: "pvb-empty", key: "empty" }, "未返回可用用量周期"));
      periods.forEach(function (period, index) {
        var remainingPct = clampPct(period.remainingPct);
        var usedPct = clampPct(period.usedPct);
        var shownPct = settings.percentMode === "used" ? usedPct : remainingPct;
        var otherPct = settings.percentMode === "used" ? remainingPct : usedPct;
        var countdown = settings.showCountdown ? formatCountdown(period.resetAt, now, countdownMode(period)) : null;
        var abs = absoluteTime(period.resetAt, now);
        var word = resetWord(period);
        var amounts = [];
        if (period.remaining !== null && period.remaining !== undefined && period.total !== null && period.total !== undefined) {
          amounts.push("剩余 " + formatCredits(period.remaining) + " / 总量 " + formatCredits(period.total));
        } else if (period.used !== null && period.used !== undefined && period.total !== null && period.total !== undefined) {
          amounts.push("已用 " + formatCredits(period.used) + " / 总量 " + formatCredits(period.total));
        } else {
          amounts.push("接口仅返回百分比");
        }
        if (kind === "qwen" && period.remaining !== null && period.remaining !== undefined) amounts[0] += " Credits";
        children.push(
          h(
            "div",
            { className: "pvb-window", key: (period.key || "win") + "-" + index },
            h(
              "div",
              { className: "pvb-window-head" },
              h("span", { className: "pvb-window-name" }, String(period.label || period.key || "用量")),
              h("span", { className: "pvb-window-pct" }, (settings.percentMode === "used" ? "已用 " : "剩余 ") + formatPct(shownPct))
            ),
            h(ProgressBar, { percent: shownPct, mode: settings.percentMode }),
            h(
              "div",
              { className: "pvb-window-meta" },
              settings.showAbsolute ? h("span", { className: "pvb-strong" }, amounts[0]) : null,
              settings.showAbsolute ? h("span", { className: "pvb-sep" }, "·") : null,
              h("span", { className: "pvb-muted" }, (settings.percentMode === "used" ? "剩余 " : "已用 ") + formatPct(otherPct))
            ),
            settings.showCountdown
              ? h(
                  "div",
                  { className: "pvb-reset" },
                  abs
                    ? h(React.Fragment, null,
                        h("span", { className: "pvb-muted" }, word + "时间："),
                        h("span", { className: "pvb-reset-abs" }, abs),
                        h("span", { className: "pvb-muted" }, countdown ? "（距" + word + " " + countdown + "）" : "")
                      )
                    : h("span", { className: "pvb-muted" }, "接口未返回" + word + "时间")
                )
              : null
          )
        );
      });
      if (kind === "qwen" && Array.isArray(data.diagnostics) && data.diagnostics.length > 0) {
        children.push(
          h("div", { className: "pvb-note", key: "diag" }, "接口提示：" + data.diagnostics.join("；"))
        );
      }
      if (kind === "qwen" && data.autoRenew === false) {
        children.push(h("div", { className: "pvb-note", key: "period-end" }, data.periodEnd ? "订阅到期：" + (absoluteTime(data.periodEnd, now) || String(data.periodEnd)) + "。" : "订阅周期结束时间未提供。"));
      }
      children.push(
        h(
          "div",
          { className: "pvb-note", key: "src" },
          kind === "ark" ? "数据来源：arkcli usage plan --product agent-plan" : "数据来源：qianwen subscription tokenplan status"
        )
      );
      return h(React.Fragment, null, children);
    }

    function SettingsSection(props) {
      var settings = props.settings;
      var busy = props.saving;
      var error = props.error;
      var onChange = props.onChange;
      return h(
        "section",
        { className: "pvb-settings", "aria-label": "显示设置" },
        h("div", { className: "pvb-settings-title" }, "显示设置"),
        h(
          "label",
          { className: "pvb-setting-row" },
          h("span", null, "百分比口径"),
          h(
            "select",
            {
              className: "pvb-select",
              value: settings.percentMode,
              disabled: busy,
              onChange: function (event) { onChange("percentMode", event.target.value); }
            },
            h("option", { value: "remaining" }, "剩余百分比"),
            h("option", { value: "used" }, "已用百分比")
          )
        ),
        h(
          "label",
          { className: "pvb-setting-row" },
          h("span", null, "自动刷新"),
          h(
            "select",
            {
              className: "pvb-select",
              value: settings.refreshSeconds,
              disabled: busy,
              onChange: function (event) { onChange("refreshSeconds", Number(event.target.value)); }
            },
            REFRESH_CHOICES.map(function (seconds) {
              return h("option", { key: seconds, value: seconds }, seconds < 60 ? seconds + " 秒" : seconds === 60 ? "1 分钟" : seconds / 60 + " 分钟");
            })
          )
        ),
        h(
          "label",
          { className: "pvb-setting-row pvb-setting-check" },
          h("span", null, "显示重置 / 到期倒计时"),
          h("input", {
            type: "checkbox",
            checked: settings.showCountdown,
            disabled: busy,
            onChange: function (event) { onChange("showCountdown", event.target.checked); }
          })
        ),
        h(
          "label",
          { className: "pvb-setting-row pvb-setting-check" },
          h("span", null, "显示剩余 / 已用绝对量"),
          h("input", {
            type: "checkbox",
            checked: settings.showAbsolute,
            disabled: busy,
            onChange: function (event) { onChange("showAbsolute", event.target.checked); }
          })
        ),
        error ? h("div", { className: "pvb-settings-error", role: "alert" }, error) : null,
        h("div", { className: "pvb-note" }, "设置保存在本机 ~/.dsh/dsh-plan-usage-state/settings.json，修改后立即生效。")
      );
    }

    function DetailPanel(props) {
      var kind = props.kind;
      var payload = props.payload;
      var error = props.error;
      var loading = props.loading;
      var now = props.now;
      var meta = PROVIDER_META[kind];
      var hasPayload = payload && payload.data;
      var data = hasPayload ? payload.data : null;
      var fetchedAt = payload && payload.fetchedAt ? payload.fetchedAt : null;
      var updated = fetchedAt ? new Date(fetchedAt).toLocaleTimeString("zh-CN", { hour12: false }) : "—";
      var payloadFailed = payload && payload.ok === false;
      var title = kind === "deepseek" ? "DeepSeek 余额与价格" : meta.label;
      var errorText = error || (payloadFailed && payload ? payload.error : null);
      var alertText = null;
      if (errorText) {
        if (payloadFailed && data && data.wallets === null && kind === "deepseek") {
          alertText = "获取余额失败：" + errorText;
        } else if (data && !payloadFailed) {
          alertText = "刷新失败（以下为上次成功数据）：" + errorText;
        } else if (data) {
          alertText = "刷新失败（以下为上次成功数据）：" + errorText;
        } else {
          alertText = errorText;
        }
      }
      return h(
        "div",
        {
          className: "pvb-panel" + (props.inline ? " pvb-panel-inline" : ""),
          role: "dialog",
          "aria-label": title + " 详情",
          ref: props.panelRef,
          style: props.style || undefined
        },
        h(
          "div",
          { className: "pvb-panel-head" },
          h("span", { className: "pvb-badge pvb-badge-" + kind }, meta.badge),
          h("span", { className: "pvb-panel-title" }, title),
          h("span", { className: "pvb-panel-updated" }, loading ? "刷新中…" : payloadFailed ? "更新失败" : "更新于 " + updated),
          h(
            "button",
            { type: "button", className: "pvb-iconbtn", title: "立即刷新", "aria-label": "立即刷新", onClick: props.onRefresh, disabled: loading },
            h(RefreshIcon, { spinning: loading })
          )
        ),
        alertText
          ? h(
              "div",
              { className: "pvb-alert", role: "alert" },
              h("span", { className: "pvb-alert-text" }, alertText),
              h("button", { type: "button", className: "pvb-linkbtn", onClick: props.onRefresh, disabled: loading }, "立即重试")
            )
          : null,
        data && kind === "deepseek" ? h(DeepSeekDetail, { data: data, now: now, modelName: props.modelName }) : null,
        data && (kind === "ark" || kind === "qwen") ? h(PeriodsDetail, { kind: kind, data: data, now: now, settings: props.settings }) : null,
        !data && !errorText ? h("div", { className: "pvb-empty" }, "正在查询用量…") : null,
        h(SettingsSection, { settings: props.settings, saving: props.savingSetting, error: props.settingsError, onChange: props.onSettingChange }),
        h(
          "div",
          { className: "pvb-panel-foot" },
          h("span", { className: "pvb-muted" }, "每 " + (props.settings.refreshSeconds < 60 ? props.settings.refreshSeconds + " 秒" : props.settings.refreshSeconds / 60 + " 分钟") + "自动刷新"),
          payload && payload.lastSuccessAt && errorText
            ? h("span", { className: "pvb-muted" }, "上次成功 " + new Date(payload.lastSuccessAt).toLocaleTimeString("zh-CN", { hour12: false }))
            : null
        )
      );
    }

    /* ------------------------------------------------------------- main widget */

    var portalFnCache;

    function getPortalFn() {
      if (portalFnCache !== undefined) return portalFnCache;
      portalFnCache = null;
      try {
        var reactDom = require("react-dom");
        if (reactDom && typeof reactDom.createPortal === "function") {
          portalFnCache = reactDom.createPortal;
        }
      } catch (error) {
        portalFnCache = null;
      }
      return portalFnCache;
    }

    function clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    function UsageEntry(props) {
      var ctx = UsageEntry.__ctx;
      var wide = !props || props.wide !== false;
      var anchorRef = useRef(null);
      var panelRef = useRef(null);
      var [panelOpen, setPanelOpen] = useState(false);
      var [panelPos, setPanelPos] = useState(null);
      var [view, setView] = useState({ kind: null, payload: null, error: null, loading: false });
      var [refreshTick, setRefreshTick] = useState(0);
      var [now, setNow] = useState(Date.now());
      var [settings, setSettings] = useState(DEFAULT_SETTINGS);
      var [savingSetting, setSavingSetting] = useState(false);
      var [settingsError, setSettingsError] = useState(null);
      var settingsRef = useRef(settings);
      settingsRef.current = settings;

      useEffect(function () {
        var stopped = false;
        requestJson(API_BASE + "/settings")
          .then(function (payload) {
            if (stopped || !payload || payload.ok !== true) return;
            setSettings(normalizeSettings(payload.settings));
          })
          .catch(function () {
            // Defaults still work when an older host half lacks /settings.
          });
        return function () { stopped = true; };
      }, []);

      var changeSetting = useCallback(function (key, value) {
        var previous = settingsRef.current;
        if (previous[key] === value) return;
        var next = Object.assign({}, previous);
        next[key] = value;
        settingsRef.current = next;
        setSettings(next);
        setSettingsError(null);
        setSavingSetting(true);
        // Send only the changed key. The optimistic update makes selects and
        // checkboxes feel immediate; a failed save restores the prior value.
        requestJson(API_BASE + "/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify((function () { var patch = {}; patch[key] = value; return patch; })())
        })
          .then(function (payload) {
            if (payload && payload.ok) {
              var saved = normalizeSettings(payload.settings);
              settingsRef.current = saved;
              setSettings(saved);
            } else {
              throw new Error((payload && payload.error) || "设置保存失败");
            }
          })
          .catch(function (error) {
            settingsRef.current = previous;
            setSettings(previous);
            setSettingsError(error && error.message ? error.message : "设置保存失败");
          })
          .finally(function () { setSavingSetting(false); });
      }, []);

      var sessionsStore = ctx && ctx.sessions ? ctx.sessions.list : undefined;
      var sessionsState = useObservable(sessionsStore, EMPTY_OBJ);
      var catalogStore = (function () {
        try {
          var dir = ctx && typeof ctx.get === "function" ? ctx.get("modelDirectories") : undefined;
          return dir ? dir.catalogState : null;
        } catch (error) {
          return null;
        }
      })();
      var catalogState = useObservable(catalogStore, EMPTY_OBJ);
      var provider = useMemo(
        function () {
          return deriveProvider(sessionsState, catalogState);
        },
        [sessionsState, catalogState]
      );
      var kind = provider.kind;
      var modelName = provider.modelName;

      // A newly selected provider starts from a clean state: no stale data from another provider.
      useEffect(
        function () {
          setPanelOpen(false);
        },
        [kind]
      );

      // Fetch the current provider immediately, then at the configured interval.
      useEffect(
        function () {
          if (!kind) return undefined;
          var stopped = false;
          var timer = null;
          var controller = null;

          var run = function () {
            if (controller) controller.abort();
            controller = typeof AbortController !== "undefined" ? new AbortController() : null;
            var timeout = setTimeout(function () {
              if (controller) controller.abort();
            }, 70000);
            setView(function (prev) {
              return {
                kind: kind,
                payload: prev.kind === kind ? prev.payload : null,
                error: prev.kind === kind ? prev.error : null,
                loading: true
              };
            });
            requestJson(API_BASE + "/snapshot?provider=" + encodeURIComponent(kind) + "&force=1", {
              signal: controller ? controller.signal : undefined
            })
              .then(function (payload) {
                if (stopped) return;
                if (payload && payload.ok) {
                  setView({ kind: kind, payload: payload, error: null, loading: false });
                } else {
                  setView(function (prev) {
                    return {
                      kind: kind,
                      payload: prev.kind === kind ? prev.payload : null,
                      error: (payload && payload.error) || "返回数据无效",
                      loading: false
                    };
                  });
                }
              })
              .catch(function (error) {
                if (stopped) return;
                setView(function (prev) {
                  return {
                    kind: kind,
                    payload: prev.kind === kind ? prev.payload : null,
                    error: error && error.message ? error.message : "网络请求失败",
                    loading: false
                  };
                });
              })
              .finally(function () {
                clearTimeout(timeout);
                if (!stopped) {
                  timer = setTimeout(run, settingsRef.current.refreshSeconds * 1000);
                }
              });
          };

          run();
          return function () {
            stopped = true;
            if (controller) controller.abort();
            if (timer) clearTimeout(timer);
          };
        },
        [kind, refreshTick, settings.refreshSeconds]
      );

      // Keep countdown labels fresh between data fetches.
      useEffect(
        function () {
          var timer = setInterval(function () {
            setNow(Date.now());
          }, 15000);
          return function () {
            clearInterval(timer);
          };
        },
        []
      );

      var updatePanelPos = function () {
        var el = anchorRef.current;
        if (!el || typeof window === "undefined") return;
        var rect = el.getBoundingClientRect();
        var vw = window.innerWidth || (document.documentElement ? document.documentElement.clientWidth : 1280) || 1280;
        var vh = window.innerHeight || (document.documentElement ? document.documentElement.clientHeight : 800) || 800;
        var width = Math.max(260, Math.min(430, vw - 24));
        var left = clamp(rect.left, 12, Math.max(12, vw - width - 12));
        var bottom = Math.max(12, vh - rect.top + 8);
        var maxHeight = Math.max(160, Math.min(540, rect.top - 16));
        setPanelPos({
          left: Math.round(left),
          bottom: Math.round(bottom),
          width: Math.round(width),
          maxHeight: Math.round(maxHeight)
        });
      };

      useEffect(
        function () {
          if (!panelOpen) return undefined;
          updatePanelPos();
          window.addEventListener("resize", updatePanelPos);
          return function () {
            window.removeEventListener("resize", updatePanelPos);
          };
        },
        [panelOpen]
      );

      useEffect(
        function () {
          if (!panelOpen) return undefined;
          var onKeyDown = function (event) {
            if (event.key === "Escape") setPanelOpen(false);
          };
          var onPointerDown = function (event) {
            var target = event.target;
            if (anchorRef.current && anchorRef.current.contains(target)) return;
            if (panelRef.current && panelRef.current.contains(target)) return;
            setPanelOpen(false);
          };
          document.addEventListener("keydown", onKeyDown);
          document.addEventListener("pointerdown", onPointerDown, true);
          return function () {
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("pointerdown", onPointerDown, true);
          };
        },
        [panelOpen]
      );

      if (!kind) return null;

      var meta = PROVIDER_META[kind];
      var payload = view.kind === kind ? view.payload : null;
      var error = view.kind === kind ? view.error : null;
      var loading = view.kind === kind ? view.loading : false;
      var data = payload && payload.data ? payload.data : null;
      var stale = Boolean(data) && Boolean(error || (payload && payload.stale));
      var staleTitle = stale ? "数据可能已过期：" + String(error || (payload && payload.error) || "") : undefined;
      var metaParts = data ? providerMetaParts(kind, data) : [];
      var title = entryTitle(kind, payload, error, now, settings);

      var togglePanel = function () {
        if (panelOpen) {
          setPanelOpen(false);
          return;
        }
        updatePanelPos();
        setPanelOpen(true);
      };

      var header = h(
        "span",
        { className: "pvb-entry-head" },
        h("span", { className: "pvb-badge pvb-badge-" + kind }, meta.badge),
        h("span", { className: "pvb-entry-name" }, meta.label),
        loading && data ? h("span", { className: "pvb-loadingdot", title: "正在刷新" }) : null,
        stale ? h("span", { className: "pvb-staledot", title: staleTitle }) : null,
        h("span", { className: "pvb-entry-chevron" }, h(ChevronIcon, { up: panelOpen }))
      );

      var metrics = h(EntryMetrics, { kind: kind, payload: payload, error: error, loading: loading, now: now, settings: settings });

      var entry = wide
        ? h(
            "button",
            {
              type: "button",
              ref: anchorRef,
              className: "pvb-entry" + (panelOpen ? " pvb-entry-open" : "") + (stale ? " pvb-entry-stale" : ""),
              "aria-expanded": panelOpen,
              "aria-haspopup": "dialog",
              "aria-label": meta.label + " 额度：" + title + "，点击查看详情",
              title: title,
              onClick: togglePanel
            },
            header,
            h(
              "span",
              { className: "pvb-entry-body" },
              metaParts.length > 0 ? h("span", { className: "pvb-entry-meta" }, metaParts.join(" · ")) : null,
              h("span", { className: "pvb-entry-metrics" }, metrics)
            )
          )
        : h(
            "button",
            {
              type: "button",
              ref: anchorRef,
              className: "pvb-entry-rail" + (panelOpen ? " pvb-entry-open" : "") + (stale ? " pvb-entry-stale" : ""),
              "aria-expanded": panelOpen,
              "aria-haspopup": "dialog",
              "aria-label": meta.label + " 额度：" + title + "，点击查看详情",
              title: title,
              onClick: togglePanel
            },
            h("span", { className: "pvb-badge pvb-badge-" + kind }, meta.badge),
            error && !data
              ? h("span", { className: "pvb-raildot pvb-raildot-err" })
              : stale
                ? h("span", { className: "pvb-raildot pvb-raildot-warn" })
                : null
          );

      var portalFn = panelOpen ? getPortalFn() : null;
      var canPortal = Boolean(portalFn) && typeof document !== "undefined" && Boolean(document.body);
      var panelNode = null;
      if (panelOpen) {
        var panelStyle = canPortal
          ? panelPos
            ? { left: panelPos.left, bottom: panelPos.bottom, width: panelPos.width, maxHeight: panelPos.maxHeight }
            : { left: 12, bottom: 80, width: 430, maxHeight: 400 }
          : undefined;
        var detail = h(DetailPanel, {
          inline: !canPortal,
          panelRef: panelRef,
          style: panelStyle,
          kind: kind,
          payload: payload,
          error: error,
          loading: loading,
          now: now,
          modelName: modelName,
          settings: settings,
          savingSetting: savingSetting,
          settingsError: settingsError,
          onSettingChange: changeSetting,
          onRefresh: function () {
            setRefreshTick(function (n) {
              return n + 1;
            });
          }
        });
        panelNode = canPortal ? portalFn(detail, document.body) : detail;
      }

      return h(
        "div",
        { className: "pvb-side" + (wide ? "" : " pvb-side-rail"), "data-provider": kind },
        h("style", null, STYLES),
        entry,
        panelNode
      );
    }

    var STYLES = `
.pvb-badge { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 6px; font-size: 10px; font-weight: 700; line-height: 1; color: #fff; letter-spacing: -0.02em; }
.pvb-badge-deepseek { background: #4d6bfe; }
.pvb-badge-ark { background: #ff6b2b; }
.pvb-badge-qwen { background: #6f5be8; }
.pvb-strong { font-weight: 600; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-muted { color: var(--dsw-alias-label-secondary, #6b7280); }
.pvb-sep { color: var(--dsw-alias-label-tertiary, #9aa0a6); margin: 0 1px; }
.pvb-err-text { color: var(--dsw-alias-state-error-primary, #d93025); }
.pvb-loadingdot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary, #4d6bfe); animation: pvb-pulse 1s ease-in-out infinite; margin: 0 1px; }
.pvb-staledot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary, #d97706); margin: 0 1px; }
@keyframes pvb-pulse { 0%, 100% { opacity: 0.3; transform: scale(0.85); } 50% { opacity: 1; transform: scale(1); } }
@keyframes pvb-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.pvb-spin { animation: pvb-spin 0.9s linear infinite; }
.pvb-iconbtn { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary, #6b7280); cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.pvb-iconbtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,0.06)); color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-iconbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe); outline-offset: -2px; }
.pvb-iconbtn:disabled { opacity: 0.55; cursor: default; }
.pvb-panel-head { display: flex; align-items: center; gap: 7px; padding-bottom: 9px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.07)); }
.pvb-panel-title { font-size: 13px; font-weight: 650; flex: 1; min-width: 0; }
.pvb-panel-updated { font-size: 11px; color: var(--dsw-alias-label-tertiary, #9aa0a6); white-space: nowrap; }
.pvb-metarow { margin: 9px 0 0; font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); }
.pvb-balance { margin: 10px 0 6px; }
.pvb-balance-label { font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); }
.pvb-balance-main { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.25; }
.pvb-balance-sub { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; margin-top: 3px; font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); }
.pvb-chip { padding: 1px 5px; border-radius: 5px; background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,0.05)); color: var(--dsw-alias-label-secondary, #6b7280); font-size: 10px; font-weight: 600; }
.pvb-section-title { margin: 12px 0 6px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.07)); font-size: 12px; font-weight: 650; }
.pvb-price-table { width: 100%; border-collapse: collapse; font-size: 11px; font-variant-numeric: tabular-nums; }
.pvb-price-table th { text-align: left; font-weight: 600; color: var(--dsw-alias-label-secondary, #6b7280); padding: 4px 5px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.08)); white-space: nowrap; }
.pvb-price-table td { padding: 5px 5px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.05)); vertical-align: top; }
.pvb-price-model { white-space: nowrap; }
.pvb-price-model-name { font-weight: 650; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-price-model-version { font-size: 10px; color: var(--dsw-alias-label-tertiary, #8b949e); margin-top: 2px; }
.pvb-price-current-tag { display: inline-block; margin-top: 4px; padding: 1px 5px; border-radius: 5px; font-size: 10px; color: var(--dsw-alias-brand-primary, #4d6bfe); background: rgba(77,107,254,0.1); }
.pvb-price-num { text-align: right; white-space: nowrap; }
.pvb-price-table th.pvb-price-num { text-align: right; }
.pvb-price-current td { background: rgba(77,107,254,0.045); }
.pvb-window { padding: 10px 0 9px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.06)); }
.pvb-metarow + .pvb-window { margin-top: 8px; }
.pvb-window:first-child { border-top: 0; padding-top: 10px; }
.pvb-window-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.pvb-window-name { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-window-pct { font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-progress { height: 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,0.08)); overflow: hidden; }
.pvb-progress-fill { height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary, #4d6bfe); transition: width 240ms ease; }
.pvb-progress-warn { background: var(--dsw-alias-state-warn-primary, #d97706); }
.pvb-progress-danger { background: var(--dsw-alias-state-error-primary, #d93025); }
.pvb-window-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 5px; margin-top: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); font-variant-numeric: tabular-nums; }
.pvb-reset { margin-top: 3px; font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); font-variant-numeric: tabular-nums; }
.pvb-reset-abs { font-weight: 600; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-note { margin-top: 8px; font-size: 10.5px; line-height: 1.55; color: var(--dsw-alias-label-tertiary, #8b949e); }
.pvb-warnline { margin-top: 4px; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-state-warn-primary, #b45309); }
.pvb-link { color: var(--dsw-alias-brand-primary, #4d6bfe); text-decoration: none; }
.pvb-link:hover { text-decoration: underline; }
.pvb-empty { padding: 12px 0; font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); }
.pvb-alert { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin: 9px 0 2px; padding: 8px 9px; border-radius: 9px; background: rgba(217, 48, 37, 0.07); border: 1px solid rgba(217, 48, 37, 0.18); color: var(--dsw-alias-state-error-primary, #c5221f); font-size: 11px; line-height: 1.5; }
.pvb-alert-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pvb-linkbtn { flex: none; padding: 0; border: 0; background: transparent; color: var(--dsw-alias-brand-primary, #4d6bfe); font: inherit; font-weight: 600; font-size: 11px; cursor: pointer; white-space: nowrap; }
.pvb-linkbtn:hover:not(:disabled) { text-decoration: underline; }
.pvb-linkbtn:disabled { opacity: 0.5; cursor: default; }
.pvb-panel-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.07)); font-size: 11px; }
.pvb-settings { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.07)); }
.pvb-settings-title { margin-bottom: 4px; font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-primary, #1f2329); }
.pvb-setting-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 30px; font-size: 11.5px; color: var(--dsw-alias-label-secondary, #6b7280); cursor: pointer; }
.pvb-setting-check input { flex: none; width: 14px; height: 14px; margin: 0; accent-color: var(--dsw-alias-brand-primary, #4d6bfe); cursor: pointer; }
.pvb-select { max-width: 150px; padding: 3px 6px; border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.12)); border-radius: 7px; background: var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, #1f2329); font: inherit; font-size: 11px; cursor: pointer; }
.pvb-select:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe); outline-offset: 1px; }
.pvb-select:disabled, .pvb-setting-check input:disabled { opacity: 0.55; cursor: default; }
.pvb-settings-error { margin-top: 5px; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-state-error-primary, #c5221f); overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .pvb-spin, .pvb-loadingdot, .pvb-progress-fill { animation: none; transition: none; } }
.pvb-panel { position: fixed; z-index: 2147483000; overflow-y: auto; overscroll-behavior: contain; box-sizing: border-box; width: 430px; max-width: calc(100vw - 24px); max-height: min(68vh, 540px); padding: 12px 14px 10px; border-radius: 14px; background: var(--dsw-alias-bg-layer-1, #ffffff); border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,0.1)); box-shadow: 0 12px 32px rgba(15,23,42,0.18), 0 2px 8px rgba(15,23,42,0.08); color: var(--dsw-alias-label-primary, #1f2329); cursor: default; }
.pvb-panel-inline { position: absolute; left: 0; bottom: calc(100% + 8px); width: min(430px, calc(100vw - 24px)); max-height: min(68vh, 540px); z-index: 1200; }
      .pvb-side { --pvb-accent: #4d6bfe; --pvb-accent-soft: rgba(77,107,254,.10); --pvb-accent-border: rgba(77,107,254,.24); position: relative; order: 2147483647; display: flex; flex-direction: column; align-items: stretch; width: 100%; min-width: 0; margin: 1px 0 3px; box-sizing: border-box; }
      .pvb-side[data-provider="ark"] { --pvb-accent: #f2601a; --pvb-accent-soft: rgba(242,96,26,.10); --pvb-accent-border: rgba(242,96,26,.26); }
      .pvb-side[data-provider="qwen"] { --pvb-accent: #6b57e0; --pvb-accent-soft: rgba(107,87,224,.10); --pvb-accent-border: rgba(107,87,224,.26); }
      .pvb-side *, .pvb-side *::before, .pvb-side *::after { box-sizing: border-box; }
      .pvb-side-rail { align-items: center; margin: 8px 0 10px; }
      .pvb-entry { appearance: none; display: flex; flex-direction: column; align-items: stretch; gap: 4px; width: 100%; min-width: 0; margin: 4px 0; padding: 8px 10px 9px; border: 1px solid var(--pvb-accent-border); border-radius: 12px; background: linear-gradient(135deg, var(--pvb-accent-soft), transparent 62%), var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, #1f2329); font: inherit; font-size: 12px; line-height: 16px; text-align: left; cursor: pointer; box-shadow: 0 1px 2px rgba(15,23,42,.04), 0 4px 12px -8px var(--pvb-accent-border); transition: border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease; }
      .pvb-entry:hover { border-color: var(--pvb-accent); box-shadow: 0 2px 4px rgba(15,23,42,.05), 0 8px 18px -10px var(--pvb-accent); transform: translateY(-1px); }
      .pvb-entry-open { border-color: var(--pvb-accent); box-shadow: 0 0 0 3px var(--pvb-accent-soft), 0 8px 18px -10px var(--pvb-accent); }
      .pvb-entry-stale { border-color: var(--dsw-alias-state-warn-primary, #d97706); }
      .pvb-entry:focus-visible, .pvb-entry-rail:focus-visible { outline: 2px solid var(--pvb-accent, var(--dsw-alias-brand-primary, #4d6bfe)); outline-offset: 2px; }
      .pvb-entry-head { display: flex; align-items: center; gap: 7px; min-width: 0; width: 100%; }
      .pvb-entry-name { flex: 1 1 auto; min-width: 0; font-size: 13.5px; line-height: 20px; font-weight: 650; letter-spacing: .01em; color: var(--dsw-alias-label-primary, #1f2329); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pvb-entry-chevron { flex: none; display: inline-flex; color: var(--dsw-alias-label-secondary, #4b5563); }
      .pvb-entry-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding-left: 27px; }
      .pvb-entry-meta { color: var(--dsw-alias-label-secondary, #4b5563); font-size: 10.5px; line-height: 14px; font-weight: 500; overflow-wrap: anywhere; }
      .pvb-entry-metrics { display: flex; flex-direction: column; align-items: stretch; gap: 0; width: 100%; min-width: 0; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary, #4b5563); font-variant-numeric: tabular-nums; }
      .pvb-win { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 6px; row-gap: 2px; width: 100%; min-width: 0; padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(15,23,42,.07)); }
      .pvb-win:first-child { padding-top: 0; border-top: 0; }
      .pvb-win-left { grid-column: 1; grid-row: 1; display: flex; align-items: baseline; justify-content: flex-start; gap: 5px; min-width: 0; }
      .pvb-win-name { font-size: 11px; line-height: 15px; font-weight: 600; letter-spacing: .01em; color: var(--dsw-alias-label-secondary, #4b5563); white-space: nowrap; }
      .pvb-win-pct { font-size: 11.5px; line-height: 15px; font-weight: 700; letter-spacing: -.01em; color: var(--dsw-alias-label-primary, #111827); white-space: nowrap; }
      .pvb-win-bar { grid-column: 1 / -1; grid-row: 2; display: block; height: 3px; min-width: 0; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, rgba(100,116,139,.18)); overflow: hidden; }
      .pvb-win-bar-fill { display: block; height: 100%; border-radius: inherit; background: var(--pvb-accent, #4d6bfe); opacity: .9; transition: width 240ms ease; }
      .pvb-win-right { grid-column: 2; grid-row: 1; justify-self: end; font-size: 10.5px; line-height: 15px; color: var(--dsw-alias-label-secondary, #4b5563); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .pvb-win-cd-val { color: var(--dsw-alias-label-primary, #111827); font-weight: 600; }
      .pvb-entry-loading { color: var(--dsw-alias-label-secondary, #4b5563); font-size: 12px; }
      .pvb-entry-error { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 2px 4px; font-size: 12px; }
      .pvb-entry-error .pvb-err-text { font-weight: 600; }
      .pvb-ds-line { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .pvb-ds-main { display: flex; align-items: baseline; gap: 6px; white-space: normal; color: var(--dsw-alias-label-primary, #111827); font-size: 12.5px; }
      .pvb-ds-main .pvb-muted { font-size: 11px; color: var(--dsw-alias-label-secondary, #4b5563); }
      .pvb-ds-main .pvb-strong { font-size: 19px; line-height: 23px; font-weight: 700; letter-spacing: -.02em; color: var(--pvb-accent, #1f2329); font-variant-numeric: tabular-nums; }
      .pvb-ds-sub { color: var(--dsw-alias-label-secondary, #4b5563); font-size: 11px; line-height: 15px; overflow-wrap: anywhere; }
      .pvb-entry-rail { appearance: none; position: relative; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; margin: 0; padding: 0; border: 0; border-radius: 50%; background: var(--pvb-accent-soft); cursor: pointer; transition: background 120ms ease; }
      .pvb-entry-rail:hover, .pvb-entry-rail.pvb-entry-open { background: var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.08)); }
      .pvb-entry-rail.pvb-entry-stale { box-shadow: inset 0 0 0 2px rgba(217,119,6,.65); }
      .pvb-side .pvb-badge { width: 21px; height: 21px; border-radius: 6px; font-size: 12px; box-shadow: 0 2px 5px rgba(15,23,42,.14); }
      .pvb-entry-rail .pvb-badge { width: 24px; height: 24px; border-radius: 7px; font-size: 13px; }
      .pvb-loadingdot, .pvb-staledot { flex: none; width: 6px; height: 6px; border-radius: 50%; }
      .pvb-loadingdot { background: var(--pvb-accent, #4d6bfe); animation: pvb-pulse 1s ease-in-out infinite; }
      .pvb-staledot { background: var(--dsw-alias-state-warn-primary, #d97706); }
      .pvb-raildot { position: absolute; top: 2px; right: 2px; width: 8px; height: 8px; border-radius: 50%; border: 2px solid var(--dsw-alias-bg-layer-1, #fff); box-sizing: content-box; }
      .pvb-raildot-err { background: #dc2626; }
      .pvb-raildot-warn { background: #d97706; }
      @media (prefers-reduced-motion: reduce) { .pvb-entry, .pvb-win-bar-fill, .pvb-entry-rail { transition: none; } .pvb-entry:hover { transform: none; } }

    `;

    function apply(ctx) {
      UsageEntry.__ctx = ctx;
      ctx.slots.inject("sidebar.footer.action", function () {
        return ctx.slots.register(
          // 始终排在侧栏入口列表最后，紧邻个人资料区上方，优先于其他插件入口。
          { name: "sidebar.footer.action", id: "dsh-plan-usage-state", order: Number.MAX_SAFE_INTEGER },
          UsageEntry
        );
      });
    }

    exports.apply = apply;
    exports.inject = ["slots", "sessions"];
    return module.exports;
  }
});
