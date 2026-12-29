/**
 * Scams Awareness Application
 * Allows users to share scam cases and video links
 */

/**
 * Configuration
 */
const scamsConfig = {
    scamsKey: "elder-love-scams",
    votingKey: "elder-love-scams-votes"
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
let scams = [];

/**
 * Extract URL from pasted content
 * Handles cases where users paste full text with URL embedded
 */
function extractUrl(text) {
    if (!text) return '';
    
    // Try to extract URL using regex
    const urlPattern = /(https?:\/\/[^\s]+)/g;
    const matches = text.match(urlPattern);
    
    if (matches && matches.length > 0) {
        // Return the first URL found, removing any trailing punctuation
        return matches[0].replace(/[.,;:!?]+$/, '');
    }
    
    // If no URL found, return the original text (it might already be just a URL)
    return text.trim();
}

/**
 * Initialize the page
 */
function initializePage() {
    setupFormSubmission();
    loadScams();
}

/**
 * Setup form submission handler
 */
function setupFormSubmission() {
    const form = document.getElementById('uploadForm');
    const videoLinkInput = document.getElementById('videoLink');
    
    if (form) {
        form.addEventListener('submit', handleFormSubmit);
    }
    
    // Add event listener to video link input to auto-extract URL
    if (videoLinkInput) {
        videoLinkInput.addEventListener('blur', function() {
            const extractedUrl = extractUrl(this.value);
            if (extractedUrl !== this.value) {
                this.value = extractedUrl;
            }
        });
    }
}

/**
 * Handle form submission
 */
async function handleFormSubmit(event) {
    event.preventDefault();
    
    const scamName = document.getElementById('scamName').value.trim();
    let videoLink = document.getElementById('videoLink').value.trim();
    const description = document.getElementById('description').value.trim();
    
    // Extract URL from the pasted content
    videoLink = extractUrl(videoLink);
    
    if (!scamName) {
        alert('请填写骗局名称！');
        return;
    }

    if (videoLink && !isAllowedVideoLink(videoLink)) {
        alert('暂不支持快手站内或其他外部视频链接，请留空或填写自有域名链接。');
        return;
    }

    // Create scam object with unique ID
    const scam = {
        id: `scam-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: scamName,
        videoLink: videoLink && isAllowedVideoLink(videoLink) ? videoLink : '',
        description: sanitizeDescription(description),
        timestamp: Date.now(),
        votes: 0
    };
    
    // Add to scams array
    scams.push(scam);
    
    // Save to storage
    try {
        await saveScams();
        alert('提交成功！感谢您的分享！');
        
        // Clear form
        document.getElementById('uploadForm').reset();
        
        // Reload scams
        loadScams();
    } catch (error) {
        console.error('Error saving scam:', error);
        alert('提交失败，请稍后重试！');
    }
}

/**
 * Save scams to storage
 */
async function saveScams() {
    const scamsData = JSON.stringify(scams);
    return new Promise((resolve, reject) => {
        updateKeyValueStore(scamsConfig.scamsKey, scamsData)
            .then(() => {
                console.log('Scams saved successfully');
                resolve();
            })
            .catch((error) => {
                console.error('Error saving scams:', error);
                reject(error);
            });
    });
}

/**
 * Load scams from storage
 */
function loadScams() {
    const loadingMessage = document.getElementById('loadingMessage');
    const scamsList = document.getElementById('scamsList');
    
    if (loadingMessage) {
        loadingMessage.style.display = 'block';
    }
    
    readKeyValueStore(scamsConfig.scamsKey, (data) => {
        if (loadingMessage) {
            loadingMessage.style.display = 'none';
        }
        
        if (data) {
            try {
                scams = JSON.parse(data);
                displayScams(scams);
            } catch (error) {
                console.error('Error parsing scams data:', error);
                scamsList.innerHTML = '<p style="text-align: center; color: #888;">暂无数据</p>';
            }
        } else {
            // Initialize with empty array
            scams = [];
            scamsList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享骗局案例，快来做第一个吧！</p>';
        }
    });
}

/**
 * Display scams
 */
function displayScams(scamsArray) {
    const scamsList = document.getElementById('scamsList');
    
    if (!scamsArray || scamsArray.length === 0) {
        scamsList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享骗局案例，快来做第一个吧！</p>';
        return;
    }
    
    // Sort by votes and timestamp
    const sortedScams = [...scamsArray].sort((a, b) => {
        if (b.votes !== a.votes) {
            return b.votes - a.votes;
        }
        return b.timestamp - a.timestamp;
    });
    
    scamsList.innerHTML = '';
    
    sortedScams.forEach(scam => {
        const scamCard = createScamCard(scam);
        scamsList.appendChild(scamCard);
    });
}

/**
 * Create a scam card element
 */
function createScamCard(scam) {
    const card = document.createElement('div');
    card.className = 'scam-card';
    
    const title = document.createElement('h3');
    title.textContent = scam.name;
    card.appendChild(title);
    
    if (isAllowedVideoLink(scam.videoLink)) {
        const videoLink = document.createElement('a');
        videoLink.href = scam.videoLink;
        videoLink.target = '_blank';
        videoLink.className = 'video-link';
        videoLink.textContent = '打开案例视频 →';
        card.appendChild(videoLink);
    }

    const safeDescription = sanitizeDescription(scam.description);
    if (safeDescription) {
        const description = document.createElement('p');
        description.className = 'description';
        description.textContent = safeDescription;
        card.appendChild(description);
    }
    
    if (scam.votes !== undefined && scam.votes > 0) {
        const votes = document.createElement('div');
        votes.className = 'votes';
        votes.textContent = `⚠️ ${scam.votes} 票`;
        card.appendChild(votes);
    }
    
    return card;
}

/**
 * Get scams for voting
 * Utility function that can be called by voting page if needed in future
 * Currently the voting page reads directly from storage for data consistency
 */
function getScamsForVoting() {
    return scams.filter(scam => scam.name && scam.name.trim());
}

// Export for potential use by voting page
if (typeof window !== 'undefined') {
    window.getScamsForVoting = getScamsForVoting;
    window.extractUrl = extractUrl;
    window.isAllowedVideoLink = isAllowedVideoLink;
}
