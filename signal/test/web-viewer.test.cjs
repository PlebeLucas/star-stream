// Teste do player web num Android simulado (Playwright + Chromium).
// Uma página faz o papel de "quem transmite" (vídeo de um canvas + canal de interação),
// igual ao protocolo do app de PC; a outra é o celular assistindo.
//   BASE=http://127.0.0.1:8787 SECRET=segredo-de-teste node test/web-viewer.test.cjs
const { chromium, devices } = require('playwright');
const assert = require('assert/strict');
const crypto = require('crypto');

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const SECRET = process.env.SECRET || 'segredo-de-teste';
const b64 = (b) => Buffer.from(b).toString('base64url');
function token(p) {
  const body = b64(JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + 3600 }));
  return body + '.' + b64(crypto.createHmac('sha256', SECRET).update(body).digest());
}

// Roda dentro da página do "transmissor"
const HOST = `
window.HOSTLOG = [];
window.startHost = (base, tok) => new Promise((resolve) => {
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; document.body.appendChild(cv);
  const g = cv.getContext('2d'); let f = 0;
  setInterval(() => { g.fillStyle = 'hsl(' + (f++ * 7) % 360 + ',80%,40%)'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('STAR ' + f, 40, 200); }, 33);
  const stream = cv.captureStream(30);
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(tok));
  const send = (o) => ws.send(JSON.stringify(o));
  const viewers = {};
  let ice = [];
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'hello') { ice = m.ice; send({ t: 'live', on: true, info: 'Teste · canvas', notify: false }); resolve(); }
    if (m.t !== 'signal' || m.data.role !== 'v') return;
    const from = m.from, d = m.data;
    if (d.kind === 'join') {
      const pc = new RTCPeerConnection({ iceServers: [] });
      viewers[from] = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      const dc = pc.createDataChannel('star');
      dc.onmessage = (e) => {
        const x = JSON.parse(e.data); HOSTLOG.push(x);
        if (x.t === 'hi') dc.send(JSON.stringify({ t: 'hello', kind: 'monitor', ctl: true }));
        if (x.t === 'react') dc.send(JSON.stringify({ t: 'react', e: x.e, by: 'OUTRO', name: 'Outro Amigo' }));
        if (x.t === 'clip') dc.send(JSON.stringify({ t: 'clipped', name: m.fromUser.name }));
      };
      pc.onicecandidate = (e) => e.candidate && send({ t: 'signal', to: from, data: { kind: 'ice', candidate: e.candidate.toJSON(), role: 'h' } });
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      send({ t: 'signal', to: from, data: { kind: 'offer', sdp: offer.sdp, role: 'h' } });
    } else if (d.kind === 'answer') await viewers[from].setRemoteDescription({ type: 'answer', sdp: d.sdp });
    else if (d.kind === 'ice') await viewers[from].addIceCandidate(d.candidate).catch(() => {});
    else if (d.kind === 'leave') HOSTLOG.push({ t: 'leave' });
  };
});`;

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

  // ---- rotas do servidor ----
  const r1 = await fetch(BASE + '/assistir/111222333', { redirect: 'manual', headers: { 'user-agent': devices['Pixel 7'].userAgent } });
  assert.equal(r1.status, 302);
  assert.equal(new URL(r1.headers.get('location')).pathname + new URL(r1.headers.get('location')).search, '/app/?watch=111222333');
  const r2 = await fetch(BASE + '/login?web=1&nonce=abcdefgh12345678', { redirect: 'manual' });
  assert.equal(r2.status, 302);
  assert.match(r2.headers.get('location'), /^https:\/\/discord\.com\/oauth2\/authorize/);
  const man = await (await fetch(BASE + '/app/manifest.json')).json();
  assert.equal(man.start_url, '/app/');
  const ic = await fetch(BASE + '/app/icon.png');
  assert.equal(ic.headers.get('content-type'), 'image/png');
  console.log('rotas: /assistir (celular), /login web, manifesto e ícone OK');

  // ---- transmissor ----
  const host = await (await browser.newContext()).newPage();
  await host.goto(BASE + '/');
  await host.addScriptTag({ content: HOST });
  await host.evaluate(([b, t]) => window.startHost(b, t), [BASE, token({ id: '111222333', name: 'Lucas', avatar: null })]);

  // ---- celular ----
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const phone = await ctx.newPage();
  const errors = [];
  phone.on('pageerror', (e) => errors.push(e.message));

  // Sem login: tela de entrar
  await phone.goto(BASE + '/app/?watch=111222333');
  assert.equal(await phone.isVisible('#btn-login'), true, 'tela de login');

  // Volta do Discord: token no # e nonce conferido → entra direto na live do link
  await phone.evaluate(() => sessionStorage.setItem('star-nonce', 'n0nce-de-teste-123'));
  const tok = token({ id: '999', name: 'Celular', avatar: null });
  await phone.goto(BASE + '/app/#' + new URLSearchParams({ token: tok, nonce: 'n0nce-de-teste-123', watch: '111222333' }));
  assert.equal(await phone.evaluate(() => location.hash), '', 'token some do endereço');
  assert.equal(await phone.evaluate(() => localStorage.getItem('star-token')), tok);
  await phone.waitForSelector('#screen-watch:not([hidden])', { timeout: 10000 });
  console.log('login web e link do aviso abrindo a live: OK');

  // Vídeo chegando
  await phone.waitForFunction(() => document.getElementById('video').videoWidth > 0, null, { timeout: 15000 });
  await phone.waitForTimeout(1500);
  const vid = await phone.evaluate(() => ({ w: video.videoWidth, h: video.videoHeight, t: video.currentTime }));
  assert.ok(vid.t > 0.3, 'vídeo andando');
  console.log(`vídeo no celular: ${vid.w}x${vid.h}, ${vid.t.toFixed(1)} s`);

  // Interação: hi → hello; reação vai e a do "outro" volta; ping; clipe
  await phone.waitForFunction(() => !document.getElementById('btn-clip').disabled, null, { timeout: 10000 });
  await phone.tap('#reacts .react:nth-child(1)');
  await phone.tap('#btn-ping');
  const pb = await phone.locator('#player').boundingBox();
  await phone.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await phone.tap('#btn-clip');
  await phone.waitForTimeout(800);
  const log = await host.evaluate(() => HOSTLOG);
  const types = log.map((x) => x.t);
  assert.ok(types.includes('hi') && types.includes('react') && types.includes('ping') && types.includes('clip'), 'interações chegaram: ' + types);
  const ping = log.find((x) => x.t === 'ping');
  assert.ok(Math.abs(ping.x - 0.5) < 0.02 && Math.abs(ping.y - 0.5) < 0.02, 'ping no centro');
  const fx = await phone.evaluate(() => ({
    reacts: [...document.querySelectorAll('.fx-react small')].map((e) => e.textContent),
    flash: !!document.querySelector('.fx-flash'),
  }));
  assert.ok(fx.reacts.includes('Outro Amigo'), 'reação de outra pessoa aparece');
  assert.ok(fx.flash, 'aviso de clipe salvo aparece');
  console.log('reação, ping e clipe pelo celular: OK');
  await phone.tap('#btn-clean');
  assert.equal(await phone.evaluate(() => getComputedStyle(document.querySelector('#player .fx-layer')).display), 'none', 'limpar tela esconde efeitos');
  assert.equal(await phone.evaluate(() => localStorage.getItem('star-clean')), '1');
  await phone.screenshot({ path: (process.env.SHOT || 'celular.png').replace('.png', '-limpo.png') });
  await phone.tap('#btn-clean');
  assert.notEqual(await phone.evaluate(() => getComputedStyle(document.querySelector('#player .fx-layer')).display), 'none');
  console.log('limpar tela: OK');
  await phone.screenshot({ path: process.env.SHOT || 'celular.png' });
  await phone.setViewportSize({ width: 915, height: 412 });
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: (process.env.SHOT || 'celular.png').replace('.png', '-deitado.png') });
  // ping desligado → controles somem sozinhos deitado
  await phone.tap('#btn-ping');
  await phone.waitForTimeout(4500);
  assert.equal(await phone.evaluate(() => document.getElementById('screen-watch').classList.contains('idle')), true, 'controles escondem deitado');
  await phone.tap('#reacts .react:nth-child(3)', { force: true }).catch(() => {});
  await phone.evaluate(() => STARFX.react(document.getElementById('player'), 'gg', 'Outro Amigo'));
  await phone.screenshot({ path: (process.env.SHOT || 'celular.png').replace('.png', '-deitado-limpo.png') });
  const pb2 = await phone.locator('#player').boundingBox();
  await phone.mouse.click(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2);
  assert.equal(await phone.evaluate(() => document.getElementById('screen-watch').classList.contains('idle')), false, 'toque mostra os controles');

  // Sair avisa quem transmite
  await phone.tap('#btn-back');
  await phone.waitForTimeout(500);
  assert.ok((await host.evaluate(() => HOSTLOG)).some((x) => x.t === 'leave'));
  assert.deepEqual(errors, [], 'sem erros na página');
  console.log('OK: player web no Android funcionando de ponta a ponta');
  await browser.close();
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
