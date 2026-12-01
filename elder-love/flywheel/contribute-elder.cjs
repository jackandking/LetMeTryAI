#!/usr/bin/env node
// 老人爱怀旧图集投稿：上传图 → 插 elder_images（带 title）→ 自动审批
//（KV_ADMIN_KEY via vault nrb_admin_key，与 womanai/nanrenbao 同源）
const fs = require('fs'), path = require('path');
const BASE = 'https://letmetry.cn';
const UPLOAD_EP = `${BASE}/image/upload`;
const INSERT_EP = `${BASE}/mysql/insert`;
const REVIEW_EP = `${BASE}/api/elder/admin/review`;
const VAULT_TOKEN = path.join(process.env.HOME, '.automation/.local/auth/vault_agent_token');

async function uploadLocalFile(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime }), path.basename(filePath));
  const r = await fetch(UPLOAD_EP, { method: 'POST', body: form });
  const j = await r.json();
  if (!j.success) throw new Error('image/upload failed: ' + JSON.stringify(j));
  return `${BASE}/${j.path}`;
}

async function getAdminKey() {
  if (process.env.NANRENBAO_ADMIN_KEY) return process.env.NANRENBAO_ADMIN_KEY;
  const token = fs.readFileSync(VAULT_TOKEN, 'utf8').trim();
  const r = await fetch(`${BASE}/api/vault/secrets/nrb_admin_key`, { headers: { 'Authorization': `Bearer ${token}` } });
  const j = await r.json();
  if (!j || !j.value) throw new Error('vault fetch failed: ' + JSON.stringify(j).slice(0, 200));
  return j.value;
}

async function submit(imgPath, title) {
  const url = await uploadLocalFile(imgPath);
  const ins = await fetch(INSERT_EP, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ table: 'elder_images', data: {
      image_url: url,
      title: (title || '').slice(0, 128) || null,
      review_status: 'pending', source_type: 'elder-nostalgia-flywheel',
      submitted_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
    } })
  });
  const j = await ins.json();
  if (!j.insertId) throw new Error('insert failed: ' + JSON.stringify(j).slice(0, 300));
  return { id: j.insertId, url };
}

async function approve(id, key) {
  const r = await fetch(REVIEW_EP, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-key': key },
    body: JSON.stringify({ id, action: 'approve' })
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}

(async () => {
  const args = process.argv.slice(2);
  // 用法：node contribute-elder.cjs <img> [title] [img2 title2 ...] —— 图片与标题成对
  if (!args.length || args.length % 2 !== 0) {
    console.error('usage: node contribute-elder.cjs <img1> <title1> [img2 <title2> ...]');
    process.exit(1);
  }
  const key = await getAdminKey();
  if (!key) { console.error('no admin key'); process.exit(2); }
  for (let i = 0; i < args.length; i += 2) {
    const [p, title] = [args[i], args[i + 1]];
    try {
      const { id, url } = await submit(p, title);
      const ap = await approve(id, key);
      console.log(`__ELDER_JSON__${JSON.stringify({ id, url, title, image: p, approveStatus: ap.status })}`);
      console.log(`id=${id} approve=${ap.status} title=${title} url=${url}`);
    } catch (e) {
      console.error(`FAIL ${p}: ${e.message}`);
      process.exitCode = 3;
    }
  }
})();
