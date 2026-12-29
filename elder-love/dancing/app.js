/**
 * Love Dancing Application
 * Allows users to share dances and Kuaishou video links
 */

/**
 * Configuration
 */
const dancingConfig = {
    dancesKey: "elder-love-dances",
    votingKey: "elder-love-dances-votes"
};

/**
 * 快手小程序 web-view 业务域名白名单（2026-12-29 官方整改）
 * 不允许 kuaishou.com（含 v.kuaishou.com 短链）等非业务域名，避免「第三方引流」与「不支持非业务域名」。
 */
const ALLOWED_LINK_HOSTS = new Set([
    'letmetryai.cn', 'www.letmetryai.cn',
    'letmetry.cn', 'www.letmetry.cn',
    'museumcheck.cn', 'www.museumcheck.cn'
]);

function isAllowedVideoLink(url) {
    if (!url || typeof url !== 'string') return false;
    try {
        const u = new URL(url.trim());
        return u.protocol === 'https:' && ALLOWED_LINK_HOSTS.has(u.hostname.toLowerCase());
    } catch {
        return false;
    }
}

function sanitizeDescription(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/https?:\/\/[^\s]+/g, '')
        .replace(/点击链接[，,]?\s*打开【快手】直接观看！?/g, '')
        .replace(/长按复制此条消息[，,]?\s*打开【快手】直接观看！?/g, '')
        .replace(/\s+/g, ' ').trim();
}

/**
 * Application state
 */
let dances = [];

/**
 * Extract URL from pasted content
 */
function extractUrl(text) {
    if (!text) return '';
    const urlPattern = /(https?:\/\/[^\s]+)/g;
    const matches = text.match(urlPattern);
    if (matches && matches.length > 0) {
        return matches[0].replace(/[.,;:!?]+$/, '');
    }
    return text.trim();
}

/**
 * Initialize the page
 */
function initializePage() {
    setupFormSubmission();
    loadDances();
}

function setupFormSubmission() {
    const form = document.getElementById('uploadForm');
    const videoLinkInput = document.getElementById('videoLink');
    if (form) {
        form.addEventListener('submit', handleFormSubmit);
    }
    if (videoLinkInput) {
        videoLinkInput.addEventListener('blur', function() {
            const extractedUrl = extractUrl(this.value);
            if (extractedUrl !== this.value) {
                this.value = extractedUrl;
            }
        });
    }
}

async function handleFormSubmit(event) {
    event.preventDefault();

    const danceName = document.getElementById('danceName').value.trim();
    let videoLink = document.getElementById('videoLink').value.trim();
    const description = document.getElementById('description').value.trim();

    videoLink = extractUrl(videoLink);

    if (!danceName) {
        alert('请填写舞名！');
        return;
    }

    if (videoLink && !isAllowedVideoLink(videoLink)) {
        alert('暂不支持快手站内或其他外部视频链接，请留空或填写自有域名链接。');
        return;
    }

    const dance = {
        id: `dance-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: danceName,
        videoLink: videoLink && isAllowedVideoLink(videoLink) ? videoLink : '',
        description: sanitizeDescription(description),
        timestamp: Date.now(),
        votes: 0
    };

    dances.push(dance);

    try {
        await saveDances();
        alert('提交成功！感谢您的分享！');
        document.getElementById('uploadForm').reset();
        loadDances();
    } catch (error) {
        console.error('Error saving dance:', error);
        alert('提交失败，请稍后重试！');
    }
}

function saveDances() {
    const dancesData = JSON.stringify(dances);
    return new Promise((resolve, reject) => {
        updateKeyValueStore(dancingConfig.dancesKey, dancesData)
            .then(() => resolve())
            .catch(err => reject(err));
    });
}

function loadDances() {
    const loadingMessage = document.getElementById('loadingMessage');
    const dancesList = document.getElementById('dancesList');

    if (loadingMessage) loadingMessage.style.display = 'block';

    readKeyValueStore(dancingConfig.dancesKey, (data) => {
        if (loadingMessage) loadingMessage.style.display = 'none';

        if (data) {
            try {
                dances = JSON.parse(data);
                displayDances(dances);
            } catch (error) {
                console.error('Error parsing dances data:', error);
                dancesList.innerHTML = '<p style="text-align: center; color: #888;">暂无数据</p>';
            }
        } else {
            dances = [];
            dancesList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享舞蹈，快来做第一个吧！</p>';
        }
    });
}

function displayDances(dancesArray) {
    const dancesList = document.getElementById('dancesList');
    if (!dancesArray || dancesArray.length === 0) {
        dancesList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享舞蹈，快来做第一个吧！</p>';
        return;
    }

    const sorted = [...dancesArray].sort((a, b) => {
        if (b.votes !== a.votes) return b.votes - a.votes;
        return b.timestamp - a.timestamp;
    });

    dancesList.innerHTML = '';
    sorted.forEach(d => {
        const card = createDanceCard(d);
        dancesList.appendChild(card);
    });
}

function createDanceCard(dance) {
    const card = document.createElement('div');
    card.className = 'dish-card';

    // Thumbnail removed per request

    const title = document.createElement('h3');
    title.textContent = dance.name;
    card.appendChild(title);

    if (isAllowedVideoLink(dance.videoLink)) {
        const videoLink = document.createElement('a');
        videoLink.href = dance.videoLink;
        videoLink.target = '_blank';
        videoLink.className = 'video-link';
        videoLink.textContent = '打开视频 →';
        card.appendChild(videoLink);
    }

    const safeDescription = sanitizeDescription(dance.description);
    if (safeDescription) {
        const description = document.createElement('p');
        description.className = 'description';
        description.textContent = safeDescription;
        card.appendChild(description);
    }

    if (dance.votes !== undefined && dance.votes > 0) {
        const votes = document.createElement('div');
        votes.className = 'votes';
        votes.textContent = `❤️ ${dance.votes} 票`;
        card.appendChild(votes);
    }

    return card;
}

function getDancesForVoting() {
    return dances.filter(d => d.name && d.name.trim());
}

if (typeof window !== 'undefined') {
    window.getDancesForVoting = getDancesForVoting;
    window.extractUrl = extractUrl;
    window.isAllowedVideoLink = isAllowedVideoLink;
}
