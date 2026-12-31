var MAX_BYTES = 8192;
var BROWSER_EVENTS = ['page_view', 'task_start', 'task_complete', 'task_error', 'cta_click', 'export'];

function failure(status, error) {
  return Response.json({ error: error }, { status: status, headers: { 'Cache-Control': 'no-store' } });
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBody(request) {
  if (!request.body) return Promise.resolve(null);
  var reader = request.body.getReader();
  var chunks = [];
  var total = 0;
  function pump() {
    return reader.read().then(function (chunk) {
      if (chunk.done) {
        var buf = new Uint8Array(total);
        var off = 0;
        for (var i = 0; i < chunks.length; i++) { buf.set(chunks[i], off); off += chunks[i].byteLength; }
        try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf)); }
        catch (e) { return Promise.reject(e); }
      }
      var val = chunk.value || new Uint8Array(0);
      total += val.byteLength;
      if (total > MAX_BYTES) {
        return reader.cancel().then(function () { return undefined; });
      }
      chunks.push(val);
      return pump();
    });
  }
  return pump();
}

function cleanProps(name, input, headers) {
  var props = {};
  if (input && typeof input === 'object') {
    if (name === 'page_view' && input.entrance === true) props.entrance = true;
    if (typeof input.referrer === 'string' && input.referrer.length <= 128 && /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(input.referrer)) {
      props.referrer = input.referrer.toLowerCase();
    }
    var utm = ['utm_source', 'utm_medium', 'utm_campaign'];
    for (var k = 0; k < utm.length; k++) {
      var v = input[utm[k]];
      if (typeof v === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(v)) props[utm[k]] = v;
    }
    if (name === 'task_error' && typeof input.reason === 'string' && /^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(input.reason)) props.reason = input.reason;
  }
  if (headers.get('x-shipsite-probe') === '1' || headers.has('x-shipsite-qa-visit') ||
      input && (input.probe === 1 || input.probe === true || input.probe === '1')) {
    props.probe = 1;
  }
  return props;
}

export function onRequestPost(context) {
  var request = context.request;
  var env = context.env;
  var origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return Promise.resolve(failure(403, 'invalid_origin'));
  var contentType = request.headers.get('content-type') || '';
  var type = contentType ? contentType.split(';')[0].trim().toLowerCase() : '';
  if (type && type !== 'application/json' && type !== 'text/plain') return Promise.resolve(failure(415, 'unsupported_media_type'));

  return readBody(request).then(function (body) {
    if (body === undefined) return failure(413, 'body_too_large');
    if (!isObject(body)) return failure(400, 'invalid_event');
    var name = body.name;
    var path = body.path;
    if (typeof name !== 'string' || BROWSER_EVENTS.indexOf(name) === -1) return failure(400, 'invalid_event_name');
    if (typeof path !== 'string' || path.length > 200 || path.charAt(0) !== '/' || /[\x00-\x1f]/.test(path)) return failure(400, 'invalid_path');
    var props = cleanProps(name, body.props, request.headers);
    var db = env && env.DB;
    if (!db || typeof db.prepare !== 'function') return failure(503, 'event_backend_unavailable');

    var bytes = crypto.getRandomValues(new Uint8Array(8));
    var hex = '';
    for (var n = 0; n < bytes.length; n++) hex += ('0' + bytes[n].toString(16)).slice(-2);
    return db.prepare('INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)')
      .bind('evt_' + hex, name, path, JSON.stringify(props), new Date().toISOString(), '')
      .run().then(function (result) {
        if (!result || !result.success) return failure(503, 'event_write_failed');
        return Response.json({ ok: true }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      }, function () { return failure(503, 'event_write_failed'); });
  }).catch(function () { return failure(400, 'invalid_json'); });
}

export function onRequest(context) {
  if (context.request.method === 'POST') return onRequestPost(context);
  return Promise.resolve(failure(405, 'method_not_allowed'));
}
