// 女人宝飞轮投稿：上传图 → 插 handsome_images → 自动审批（KV_ADMIN_KEY via vault nrb_admin_key）
const fs = require('fs'), path = require('path');
const BASE = 'https://letmetry.cn';
const UPLOAD_EP = `${BASE}/image/upload`;
const INSERT_EP = `${BASE}/mysql/insert`;
const REVIEW_EP = `${BASE}/api/womanai/admin/review`;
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

async function submit(imgPath, sourceType) {
  const url = await uploadLocalFile(imgPath);
  const ins = await fetch(INSERT_EP, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ table: 'handsome_images', data: {
      image_url: url, review_status: 'pending', source_type: sourceType || 'automation', submitted_at: new Date().toISOString().slice(0, 19).replace('T', ' ')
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
  const imgs = process.argv.slice(2);
  if (!imgs.length) { console.error('usage: node contribute-womanai.cjs <img1> [img2] ...'); process.exit(1); }
  const key = await getAdminKey();
  if (!key) { console.error('no admin key'); process.exit(2); }
  for (const p of imgs) {
    try {
      const { id, url } = await submit(p);
      const ap = await approve(id, key);
      console.log(`__WNB_JSON__${JSON.stringify({ id, url, image: p, approveStatus: ap.status })}`);
      console.log(`id=${id} approve=${ap.status} url=${url}`);
    } catch (e) {
      console.error(`FAIL ${p}: ${e.message}`);
      process.exitCode = 3;
    }
  }
})();
