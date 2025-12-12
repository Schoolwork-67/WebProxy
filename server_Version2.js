// server.js
const express = require('express');
const fetch = require('node-fetch');
const cheerio = require('cheerio');
const multer = require('multer');
const { URL } = require('url');
const app = express();
const upload = multer();
const PORT = process.env.PORT || 3000;

function safeParseUrl(u) {
  try {
    const url = new URL(u);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url;
  } catch (e) {
    return null;
  }
}

app.get('/proxy', async (req, res) => {
  const target = req.query.url;
  if (!target) return res.status(400).send('Missing ?url parameter');
  const parsed = safeParseUrl(target);
  if (!parsed) return res.status(400).send('Invalid URL');

  try {
    const upstreamRes = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: { 'User-Agent': 'Simple-Proxy/1.0' }
    });

    const contentType = upstreamRes.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const raw = await upstreamRes.text();
      const $ = cheerio.load(raw, { decodeEntities: false });

      // remove CSP metas
      $('meta[http-equiv]').each((i, el) => {
        const eq = ($(el).attr('http-equiv') || '').toLowerCase();
        if (eq === 'content-security-policy' || eq === 'content-security-policy-report-only') $(el).remove();
      });
      $('base').remove();

      const baseUrl = parsed.toString();
      function rewriteAttr(i, attrVal, base) {
        if (!attrVal) return attrVal;
        if (/^(data:|javascript:|mailto:|#)/i.test(attrVal)) return attrVal;
        try {
          const absolute = new URL(attrVal, base).toString();
          return `/proxy?url=${encodeURIComponent(absolute)}`;
        } catch (e) {
          return attrVal;
        }
      }

      $('a[href]').each((i, el) => { $(el).attr('href', rewriteAttr(i, $(el).attr('href'), baseUrl)); });
      $('link[href]').each((i, el) => { $(el).attr('href', rewriteAttr(i, $(el).attr('href'), baseUrl)); });
      $('script[src]').each((i, el) => { $(el).attr('src', rewriteAttr(i, $(el).attr('src'), baseUrl)); });
      $('img[src]').each((i, el) => { $(el).attr('src', rewriteAttr(i, $(el).attr('src'), baseUrl)); });
      $('iframe[src]').each((i, el) => { $(el).attr('src', rewriteAttr(i, $(el).attr('src'), baseUrl)); });
      $('form[action]').each((i, el) => {
        const v = $(el).attr('action') || '';
        $(el).attr('action', '/proxy-post');
        $(el).attr('method', 'post');
        $(el).find('input[name="_proxy_target"]').remove();
        $(el).prepend(`<input type="hidden" name="_proxy_target" value="${encodeURIComponent(v ? new URL(v, baseUrl).toString() : baseUrl)}">`);
      });

      $('body').prepend(`<div style="background:#111;color:#fff;padding:6px 10px;font-size:12px;">
        Proxied: <a href="${parsed.toString()}" target="_blank" rel="noopener" style="color:#ffd;">Open original</a>
      </div>`);

      const outHtml = $.html({ decodeEntities: false });
      res.set('content-type', 'text/html; charset=utf-8');
      res.send(outHtml);
      return;
    }

    // Non-HTML stream
    const ct = upstreamRes.headers.get('content-type') || 'application/octet-stream';
    res.set('content-type', ct);
    upstreamRes.body.pipe(res);
  } catch (err) {
    console.error('proxy error', err);
    res.status(502).send('Proxy fetch failed: ' + String(err));
  }
});

app.post('/proxy-post', upload.none(), async (req, res) => {
  const targetEncoded = req.body && req.body._proxy_target;
  if (!targetEncoded) return res.status(400).send('Missing _proxy_target');
  const target = decodeURIComponent(targetEncoded);
  const parsed = safeParseUrl(target);
  if (!parsed) return res.status(400).send('Invalid target');

  const formData = new URLSearchParams();
  for (const k in req.body) {
    if (k === '_proxy_target') continue;
    formData.append(k, req.body[k]);
  }

  try {
    const upstreamRes = await fetch(parsed.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Simple-Proxy/1.0' },
      body: formData.toString()
    });

    const contentType = upstreamRes.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const raw = await upstreamRes.text();
      const $ = cheerio.load(raw, { decodeEntities: false });
      $('meta[http-equiv]').each((i, el) => {
        const eq = ($(el).attr('http-equiv') || '').toLowerCase();
        if (eq === 'content-security-policy' || eq === 'content-security-policy-report-only') $(el).remove();
      });
      $('base').remove();
      const outHtml = $.html({ decodeEntities: false });
      res.set('content-type', 'text/html; charset=utf-8');
      res.send(outHtml);
      return;
    }

    const ct = upstreamRes.headers.get('content-type') || 'application/octet-stream';
    res.set('content-type', ct);
    upstreamRes.body.pipe(res);
  } catch (err) {
    console.error('proxy-post error', err);
    res.status(502).send('Proxy POST failed: ' + String(err));
  }
});

// static index UI
app.use(express.static(__dirname, { index: 'index.html' }));

// IMPORTANT: bind to 0.0.0.0 so Codespaces port-forward can reach it
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Proxy server listening on http://localhost:${PORT}`);
});