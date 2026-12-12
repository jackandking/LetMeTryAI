// 新增动画时在此添加一项，并把动画放到同级目录（含 index.html）
const ANIMATIONS = [
    { id: 'moonlit-cave', name: '月夜洞穴', desc: 'Canvas · 萤火虫 · 流动云 · 视差' }
];

document.addEventListener('DOMContentLoaded', () => {
    const grid = document.getElementById('grid');
    grid.innerHTML = ANIMATIONS.map(a =>
        `<a class="card" href="${a.id}/"><h3>${a.name}</h3><small>${a.desc}</small></a>`
    ).join('');
});
