/* China Mobile mark31, local-only credentials. No reward/exchange requests. */
(async () => {
  'use strict';
  const BASE = 'https://wx.10086.cn/qwhdhub/api/mark/mark31/';
  const AUTH = 'cmcc31.auth.v1', LOCK = 'cmcc31.lock.v1';
  const now = () => Date.now();
  const day = () => new Date(now() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '');
  const fault = code => new Error(code);
  const codes = new Set(['OPTIONS', 'HEADERS', 'STORE_READ', 'STORE_JSON', 'STORE_WRITE', 'NETWORK', 'AUTH_HTTP', 'HTTP', 'JSON', 'BUSINESS', 'SCHEMA']);
  const phases = new Set(['OPTIONS', 'CAPTURE', 'LOCAL_AUTH', 'LOCK', 'PRECHECK', 'INTENT', 'DOMARK', 'VERIFY']);
  let phase = 'OPTIONS';
  const diagnostic = e => {
    const code = e && codes.has(e.message) ? e.message : 'INTERNAL';
    const http = e && Number.isInteger(e.httpStatus) && e.httpStatus >= 100 && e.httpStatus <= 599 ? ':' + e.httpStatus : '';
    return '[' + (phases.has(phase) ? phase : 'INTERNAL') + '/' + code + (['HTTP', 'AUTH_HTTP'].includes(code) ? http : '') + ']';
  };
  const rawRead = k => { try { return $persistentStore.read(k); } catch (_) { throw fault('STORE_READ'); } };
  const parse = text => { try { return JSON.parse(text); } catch (_) { throw fault('JSON'); } };
  const read = k => { const raw = rawRead(k); try { return JSON.parse(raw || 'null'); } catch (_) { throw fault('STORE_JSON'); } };
  const write = (k, v) => { try { if (!$persistentStore.write(JSON.stringify(v), k)) throw fault('STORE_WRITE'); } catch (_) { throw fault('STORE_WRITE'); } };
  const notify = text => $notification.post('中国移动·签到有礼', '', text);
  const valid = x => x && x.success === true && x.code === 'SUCCESS' && x.data && Array.isArray(x.data.markstatus);
  const todayStatus = (x, d) => {
    if (!valid(x)) throw new Error('SCHEMA');
    const rows = x.data.markstatus.filter(r => r && r.date === d);
    if (rows.length !== 1 || !['0', '1', '2'].includes(String(rows[0].status))) throw new Error('SCHEMA');
    return String(rows[0].status);
  };
  const headers = input => {
    const out = {};
    const entries = Array.isArray(input) ? input.map(h => [h.field, h.value]) : Object.entries(input || {});
    for (const [key, value] of entries) {
      const k = String(key).toLowerCase();
      if (!['cookie', 'login-check', 'user-agent', 'referer', 'x-requested-with'].includes(k)) continue;
      const v = Array.isArray(value) ? value.join(k === 'cookie' ? '; ' : '') : String(value || '');
      if (!v || /[\r\n]/.test(v)) throw new Error('HEADERS');
      if (out[k] && k !== 'cookie') throw new Error('HEADERS');
      out[k] = out[k] ? out[k] + '; ' + v : v;
    }
    if (!out.cookie || !out['login-check'] || !out['user-agent']) throw new Error('HEADERS');
    if (out.referer && !/^https:\/\/wx\.10086\.cn\//.test(out.referer)) throw new Error('HEADERS');
    return out;
  };
  let owner = null;
  try {
    // Strict options: unknown/duplicate keys and non-boolean switches fail closed.
    const options = {capture: true, capture_notify: true, auto_checkin: false, mode: 'query', credential_max_days: 0};
    const arg = typeof $argument === 'string' ? $argument.trim() : '';
    if (arg === 'checkin') { options.mode = 'checkin'; options.auto_checkin = true; }
    else if (arg) {
      const seen = new Set();
      for (const pair of arg.split('&')) {
        const parts = pair.split('=');
        if (parts.length !== 2 || seen.has(parts[0]) || !Object.prototype.hasOwnProperty.call(options, parts[0])) throw new Error('OPTIONS');
        const [key, value] = parts; seen.add(key);
        if (key === 'mode') {
          if (!['query', 'checkin'].includes(value)) throw new Error('OPTIONS');
          options.mode = value;
        } else if (key === 'credential_max_days') {
          if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 36500) throw new Error('OPTIONS');
          options[key] = Number(value);
        } else {
          if (!['true', 'false'].includes(value)) throw new Error('OPTIONS');
          options[key] = value === 'true';
        }
      }
    }
    // A response hook also receives request headers. Promote only server-validated credentials.
    if (typeof $request !== 'undefined') {
      phase = 'CAPTURE';
      if (!options.capture) return;
      if ($request.url !== BASE + 'markstatus' || $request.method !== 'POST' || typeof $response === 'undefined') return;
      if (Number($response.status) !== 200) return;
      const busy = read(LOCK);
      if (busy && busy.until > now()) return; // Avoid promoting our own scripted status requests.
      const data = parse($response.body);
      todayStatus(data, day());
      const h = headers($request.headers);
      const old = read(AUTH);
      const lastNotice = old && old.lastNotifiedAt;
      const shouldNotify = options.capture_notify && (!Number.isFinite(lastNotice) || now() < lastNotice || now() - lastNotice >= 60000);
      write(AUTH, {headers: h, capturedAt: now(), invalid: false, lastNotifiedAt: shouldNotify ? now() : lastNotice});
      if (shouldNotify) notify('捕获成功：已验证并保存本机登录凭据；默认无本地时限，每次运行先验证服务端状态（不代表续期）。是否自动签到由 auto_checkin 参数控制。');
      return;
    }
    // Disabled scheduled signup performs no requests and no credential/lock writes.
    if (options.mode === 'checkin' && !options.auto_checkin) return;
    phase = 'LOCAL_AUTH';
    const a = read(AUTH);
    const recapture = '请开启 capture=true，手动登录并打开官方签到页重新捕获；不必点击签到或领奖。';
    if (!a || a.invalid || !Number.isFinite(a.capturedAt) || now() < a.capturedAt) {
      notify('凭据缺失、已失效或捕获时间异常。' + recapture); return;
    }
    if (options.credential_max_days > 0 && now() - a.capturedAt >= options.credential_max_days * 86400000) {
      notify('凭据已达自设本地期限，原数据保留；可调整 credential_max_days 或重新捕获。' + recapture); return;
    }
    const h = headers(a.headers);
    phase = 'LOCK';
    const existing = read(LOCK);
    if (existing && existing.until > now()) return;
    owner = now() + '-' + Math.random().toString(36).slice(2);
    write(LOCK, {owner, until: now() + 90000});
    await new Promise(resolve => setTimeout(resolve, 150));
    const owns = () => { const l = read(LOCK); return l && l.owner === owner && l.until > now(); };
    if (!owns()) return;
    const d = day(), attemptKey = 'cmcc31.attempt.' + d;
    const expire = () => {
      const current = read(AUTH);
      if (current && current.capturedAt === a.capturedAt && JSON.stringify(current.headers) === JSON.stringify(a.headers)) {
        current.invalid = true; write(AUTH, current);
      }
    };
    const post = (endpoint, body) => new Promise((resolve, reject) => {
      $httpClient.post({url: BASE + endpoint, headers: Object.assign({}, h, {
        'content-type': 'application/json', accept: 'application/json', origin: 'https://wx.10086.cn'
      }), body: JSON.stringify(body), timeout: 12, 'auto-redirect': false}, (error, response, text) => {
        try {
          if (error) throw fault('NETWORK');
          const status = Number(response && response.status);
          if (status === 401 || status === 403) {
            const e = fault('AUTH_HTTP'); e.httpStatus = status;
            expire(); notify('安全停止 ' + diagnostic(e) + '：服务端返回401/403，凭据已标记失效，原数据保留。' + recapture); throw e;
          }
          if (status !== 200) { const e = fault('HTTP'); e.httpStatus = status; throw e; }
          const x = parse(text);
          // No raw business codes/messages: no documented safe failure-code allowlist yet.
          if (!x || x.success !== true || x.code !== 'SUCCESS') throw fault('BUSINESS');
          resolve(x);
        } catch (e) { reject(e); }
      });
    });
    phase = 'PRECHECK';
    const pre = await post('markstatus', {});
    const s = todayStatus(pre, d);
    if (s !== '0') { notify(s === '1' ? '今日已签到；未执行重复签到。奖励请手动查看/领取。' : '今日为已处理或特殊状态2；安全跳过，请手动确认。'); return; }
    if (options.mode !== 'checkin' || !options.auto_checkin) { notify('今日尚未签到；当前为仅查询模式。'); return; }
    phase = 'INTENT';
    if (rawRead(attemptKey)) { notify('今日已有签到尝试记录，不自动重试；请手动核实。'); return; }
    if (!owns() || day() !== d) { notify('锁已失效或中国日期变更，已停止。'); return; }
    // Durable intent written before sending: failures/timeouts never trigger another domark today.
    write(attemptKey, {owner, state: 'attempted'});
    if (!owns() || read(attemptKey).owner !== owner) return;
    phase = 'DOMARK';
    let submitFailure = '';
    try { await post('domark', {date: d}); } catch (e) {
      if (e.message === 'AUTH_HTTP') return;
      submitFailure = diagnostic(e); // Preserve submission cause across verification; never resend.
    }
    if (day() !== d) { notify('跨中国日期，签到结果待手动核实；不重试。' + submitFailure); return; }
    phase = 'VERIFY';
    try {
      const after = await post('markstatus', {});
      if (todayStatus(after, d) === '1') {
        write(attemptKey, {owner, state: 'verified'});
        notify('今日签到已由状态接口确认。累计奖励请手动领取；流量券须另外兑换。' + submitFailure);
      } else notify('签到未获状态确认；保留尝试记录，不重试，请手动核实。' + submitFailure);
    } catch (e) { if (e.message !== 'AUTH_HTTP') notify('签到后状态验证失败 ' + diagnostic(e) + submitFailure + '；保留尝试记录，不重试，请手动核实。'); }
  } catch (e) {
    // Only finite local enums and bounded HTTP status; never exception/server text or credentials.
    if (e.message !== 'AUTH_HTTP') notify(typeof $request !== 'undefined' ? '捕获未通过校验 ' + diagnostic(e) + '，原有凭据未被替换。' : '安全停止 ' + diagnostic(e) + '：未自动重试签到。请手动检查官方签到页；仅确认登录失效或凭据缺失时重新捕获。');
  } finally {
    try { const l = read(LOCK); if (owner && l && l.owner === owner) $persistentStore.write('', LOCK); } catch (_) {}
    $done({});
  }
})();
