/**
 * Love Cooking Application
 * Allows users to share dishes and Kuaishou video links
 */

/**
 * Configuration
 */
const cookingConfig = {
    dishesKey: "elder-love-dishes",
    votingKey: "elder-love-dishes-votes"
};

/**
 * 快手小程序 web-view 业务域名白名单（2026-12-29 官方整改）
 * 快手小程序不允许 web-view 加载 kuaishou.com（含 v.kuaishou.com 短链）等非业务域名，
 * 否则弹「不支持非业务域名」并被判定功能异常。提交与渲染两端同时硬闸。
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
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Application state
 */
let dishes = [];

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
    loadDishes();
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
    
    const dishName = document.getElementById('dishName').value.trim();
    let videoLink = document.getElementById('videoLink').value.trim();
    const description = document.getElementById('description').value.trim();
    
    // Extract URL from the pasted content
    videoLink = extractUrl(videoLink);
    
    if (!dishName) {
        alert('请填写菜名！');
        return;
    }

    if (videoLink && !isAllowedVideoLink(videoLink)) {
        alert('暂不支持快手站内或其他外部视频链接，请留空或填写自有域名链接。');
        return;
    }

    // Create dish object with unique ID
    const dish = {
        id: `dish-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        name: dishName,
        videoLink: videoLink && isAllowedVideoLink(videoLink) ? videoLink : '',
        description: sanitizeDescription(description),
        timestamp: Date.now(),
        votes: 0
    };
    
    // Add to dishes array
    dishes.push(dish);
    
    // Save to storage
    try {
        await saveDishes();
        alert('提交成功！感谢您的分享！');
        
        // Clear form
        document.getElementById('uploadForm').reset();
        
        // Reload dishes
        loadDishes();
    } catch (error) {
        console.error('Error saving dish:', error);
        alert('提交失败，请稍后重试！');
    }
}

/**
 * Save dishes to storage
 */
async function saveDishes() {
    const dishesData = JSON.stringify(dishes);
    return new Promise((resolve, reject) => {
        updateKeyValueStore(cookingConfig.dishesKey, dishesData)
            .then(() => {
                console.log('Dishes saved successfully');
                resolve();
            })
            .catch((error) => {
                console.error('Error saving dishes:', error);
                reject(error);
            });
    });
}

/**
 * Load dishes from storage
 */
function loadDishes() {
    const loadingMessage = document.getElementById('loadingMessage');
    const dishesList = document.getElementById('dishesList');
    
    if (loadingMessage) {
        loadingMessage.style.display = 'block';
    }
    
    readKeyValueStore(cookingConfig.dishesKey, (data) => {
        if (loadingMessage) {
            loadingMessage.style.display = 'none';
        }
        
        if (data) {
            try {
                dishes = JSON.parse(data);
                displayDishes(dishes);
            } catch (error) {
                console.error('Error parsing dishes data:', error);
                dishesList.innerHTML = '<p style="text-align: center; color: #888;">暂无数据</p>';
            }
        } else {
            // Initialize with empty array
            dishes = [];
            dishesList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享菜谱，快来做第一个吧！</p>';
        }
    });
}

/**
 * Display dishes
 */
function displayDishes(dishesArray) {
    const dishesList = document.getElementById('dishesList');
    
    if (!dishesArray || dishesArray.length === 0) {
        dishesList.innerHTML = '<p style="text-align: center; color: #888;">还没有人分享菜谱，快来做第一个吧！</p>';
        return;
    }
    
    // Sort by votes and timestamp
    const sortedDishes = [...dishesArray].sort((a, b) => {
        if (b.votes !== a.votes) {
            return b.votes - a.votes;
        }
        return b.timestamp - a.timestamp;
    });
    
    dishesList.innerHTML = '';
    
    sortedDishes.forEach(dish => {
        const dishCard = createDishCard(dish);
        dishesList.appendChild(dishCard);
    });
}

/**
 * Create a dish card element
 */
function createDishCard(dish) {
    const card = document.createElement('div');
    card.className = 'dish-card';
    
    const title = document.createElement('h3');
    title.textContent = dish.name;
    card.appendChild(title);
    
    if (isAllowedVideoLink(dish.videoLink)) {
        const videoLink = document.createElement('a');
        videoLink.href = dish.videoLink;
        videoLink.target = '_blank';
        videoLink.className = 'video-link';
        videoLink.textContent = '打开视频 →';
        card.appendChild(videoLink);
    }

    const safeDescription = sanitizeDescription(dish.description);
    if (safeDescription) {
        const description = document.createElement('p');
        description.className = 'description';
        description.textContent = safeDescription;
        card.appendChild(description);
    }
    
    if (dish.votes !== undefined && dish.votes > 0) {
        const votes = document.createElement('div');
        votes.className = 'votes';
        votes.textContent = `❤️ ${dish.votes} 票`;
        card.appendChild(votes);
    }
    
    return card;
}

/**
 * Get dishes for voting
 * Utility function that can be called by voting page if needed in future
 * Currently the voting page reads directly from storage for data consistency
 */
function getDishesForVoting() {
    return dishes.filter(dish => dish.name && dish.name.trim());
}

// Export for potential use by voting page
if (typeof window !== 'undefined') {
    window.getDishesForVoting = getDishesForVoting;
    window.extractUrl = extractUrl;
    window.isAllowedVideoLink = isAllowedVideoLink;
}
