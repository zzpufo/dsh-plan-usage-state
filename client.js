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
      deepseek: { label: "DeepSeek" },
      ark: { label: "火山方舟 Agent Plan" },
      qwen: { label: "千问 Token Plan" }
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

    // 颜色只反映“已用占总量”的真实比例（优先用未四舍五入的 used / total），
    // 与 percentMode（剩余/已用展示）无关：0–40% 纯绿，40–60% 绿渐变为鲜黄，
    // 60–75% 纯黄，75–85% 黄渐变为红，>=85% 纯红（连续过渡不取整数阶梯）。
    function usedRatioOf(period) {
      if (!period || typeof period !== "object") return null;
      var rawUsed = period.used;
      var used = Number(rawUsed);
      var total = Number(period.total);
      if (rawUsed !== null && rawUsed !== undefined && rawUsed !== "" && isFinite(used) && isFinite(total) && total > 0) {
        return Math.max(0, Math.min(1, used / total));
      }
      var rawPct = period.usedPct;
      var up = Number(rawPct);
      if (rawPct !== null && rawPct !== undefined && rawPct !== "" && isFinite(up)) {
        return Math.max(0, Math.min(100, up)) / 100;
      }
      return null;
    }

    function lerpHexColor(hexA, hexB, t) {
      var k = Math.max(0, Math.min(1, t));
      var rA = parseInt(hexA.slice(1, 3), 16), gA = parseInt(hexA.slice(3, 5), 16), bA = parseInt(hexA.slice(5, 7), 16);
      var rB = parseInt(hexB.slice(1, 3), 16), gB = parseInt(hexB.slice(3, 5), 16), bB = parseInt(hexB.slice(5, 7), 16);
      var toHex = function (n) { return ("0" + Math.round(n).toString(16)).slice(-2); };
      return "#" + toHex(rA + (rB - rA) * k) + toHex(gA + (gB - gA) * k) + toHex(bA + (bB - bA) * k);
    }

    function usageBarColor(usedRatio) {
      if (usedRatio === null || usedRatio === undefined || !isFinite(usedRatio)) return "#94a3b8";
      var u = Math.max(0, Math.min(100, usedRatio * 100));
      if (u <= 40) return "#16a34a";
      if (u < 60) return lerpHexColor("#16a34a", "#eab308", (u - 40) / 20);
      if (u <= 75) return "#eab308";
      if (u < 85) return lerpHexColor("#eab308", "#dc2626", (u - 75) / 10);
      return "#dc2626";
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
          h("span", { className: "pvb-win-bar-fill", style: { width: clampPct(pct) + "%", backgroundColor: usageBarColor(usedRatioOf(period)) } })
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

    var BRAND_PATHS = {
      deepseek: [
        ["M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z", "#4D6BFE"]
      ],
      qwen: [
        ["M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z", "#082dff"]
      ],
      ark: [
        ["M19.44 10.153l-2.936 11.586a.215.215 0 00.214.261h5.87a.215.215 0 00.214-.261l-2.95-11.586a.214.214 0 00-.412 0zM3.28 12.778l-2.275 8.96A.214.214 0 001.22 22h4.532a.212.212 0 00.214-.165.214.214 0 000-.097l-2.276-8.96a.214.214 0 00-.41 0z", "#00E5E5"],
        ["M7.29 5.359L3.148 21.738a.215.215 0 00.203.261h8.29a.214.214 0 00.215-.261L7.7 5.358a.214.214 0 00-.41 0z", "#006EFF"],
        ["M14.44.15a.214.214 0 00-.41 0L8.366 21.739a.214.214 0 00.214.261H19.9a.216.216 0 00.171-.078.214.214 0 00.044-.183L14.439.15z", "#006EFF"],
        ["M10.278 7.741L6.685 21.736a.214.214 0 00.214.264h7.17a.215.215 0 00.214-.264L10.688 7.741a.214.214 0 00-.41 0z", "#00E5E5"]
      ]
    };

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

    function BrandLogo(props) {
      var kind = props.kind;
      var size = props.size || 20;
      var paths = BRAND_PATHS[kind] || [];
      var children = paths.map(function (pair, i) {
        return h("path", { key: i, d: pair[0], fill: pair[1] });
      });
      return h(
        "svg",
        { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false", className: "pvb-brand-logo", style: { display: "block", flex: "none" } },
        children
      );
    }

    /* --------------------------------------------------------------- details */

    function ProgressBar(props) {
      var pct = clampPct(props.percent);
      var usedRatio = usedRatioOf(props.period);
      if (usedRatio === null) usedRatio = props.mode === "used" ? pct / 100 : (100 - pct) / 100;
      return h(
        "div",
        { className: "pvb-progress", role: "progressbar", "aria-label": (props.mode === "used" ? "已用" : "剩余") + "比例", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(pct) },
        h("div", { className: "pvb-progress-fill", style: { width: Math.max(pct > 0 ? 2 : 0, pct) + "%", backgroundColor: usageBarColor(usedRatio) } })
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
            h(ProgressBar, { percent: shownPct, mode: settings.percentMode, period: period }),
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
          h(BrandLogo, { kind: kind, size: 19 }),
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
        h(BrandLogo, { kind: kind, size: 20 }),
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
            h(BrandLogo, { kind: kind, size: 22 }),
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
.pvb-brand-logo { flex: none; }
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
.pvb-progress { height: 6px; border-radius: 999px; background: rgba(148,163,184,.22); overflow: hidden; }
.pvb-progress-fill { height: 100%; border-radius: inherit; background: #94a3b8; transition: width 240ms ease, background-color 180ms ease; }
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
      .pvb-side { --pvb-accent: #4d6bfe; --pvb-accent-soft: rgba(77,107,254,.11); --pvb-accent-border: rgba(77,107,254,.22); position: relative; order: 2147483647; display: flex; flex-direction: column; align-items: stretch; width: 100%; min-width: 0; margin: 1px 0 3px; box-sizing: border-box; }
      .pvb-side[data-provider="ark"] { --pvb-accent: #006eff; --pvb-accent-soft: rgba(0,110,255,.10); --pvb-accent-border: rgba(0,110,255,.20); }
      .pvb-side[data-provider="qwen"] { --pvb-accent: #2447ff; --pvb-accent-soft: rgba(8,45,255,.085); --pvb-accent-border: rgba(8,45,255,.18); }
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
      .pvb-win-bar { grid-column: 1 / -1; grid-row: 2; display: block; height: 5px; min-width: 0; border-radius: 999px; background: rgba(148,163,184,.22); overflow: hidden; }
      .pvb-win-bar-fill { display: block; height: 100%; border-radius: inherit; background-color: #94a3b8; transition: width 240ms ease, background-color 180ms ease; }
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
