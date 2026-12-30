/* KS web-view 合规：页面内常驻确认弹窗替代原生 alert/confirm，避免快手 web-view 弹窗头暴露「网址为 https://… 的网页显示」（第三方引流），同时满足「播放广告前明确告知解锁」 */
(function () {
  if (window.__ksDialogPatched) return;
  window.__ksDialogPatched = true;
  function isKS() {
    try {
      var ua = (navigator.userAgent || '').toLowerCase();
      return (typeof window.ks !== 'undefined' && !!window.ks.navigateTo)
        || ua.indexOf('kwai') !== -1 || ua.indexOf('kuaishou') !== -1
        || (window.location.search || '').indexOf('affiliate=KS') !== -1;
    } catch (e) { return false; }
  }
  function ksToast(msg) {
    var el = document.createElement('div');
    el.setAttribute('data-ks-toast', '1');
    el.textContent = String(msg);
    el.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);'
      + 'z-index:2147483647;max-width:80vw;padding:16px 20px;border-radius:12px;'
      + 'background:rgba(0,0,0,.85);color:#fff;font-size:15px;line-height:1.5;'
      + 'text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.3);pointer-events:none;';
    (document.body || document.documentElement).appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1800);
  }
  window.ksToast = ksToast;
  function ksAdConfirm(msg, onOk) {
    var wrap = document.createElement('div');
    wrap.setAttribute('data-ks-ad-confirm', '1');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.6);'
      + 'display:flex;align-items:center;justify-content:center;padding:20px;';
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;max-width:340px;background:#fff;color:#222;border-radius:14px;'
      + 'padding:22px 20px;box-shadow:0 10px 40px rgba(0,0,0,.3);font-family:-apple-system,BlinkMacSystemFont,sans-serif;';
    var text = document.createElement('div');
    text.setAttribute('data-ks-ad-confirm-text', '1');
    text.textContent = String(msg || '接下来将播放一段广告，结束后即可解锁相关内容，是否继续？');
    text.style.cssText = 'font-size:16px;line-height:1.6;text-align:center;margin-bottom:20px;';
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;';
    function close() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }
    function btn(label, primary, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.setAttribute('data-ks-ad-confirm-btn', primary ? 'ok' : 'cancel');
      b.style.cssText = 'flex:1;padding:11px 0;border:0;border-radius:9px;font-size:15px;font-weight:600;cursor:pointer;'
        + (primary ? 'background:#ff4d4f;color:#fff;' : 'background:#f2f2f2;color:#555;');
      b.addEventListener('click', function (e) { e.stopPropagation(); close(); if (fn) fn(); });
      return b;
    }
    row.appendChild(btn('取消', false, null));
    row.appendChild(btn('播放广告解锁', true, onOk));
    box.appendChild(text); box.appendChild(row); wrap.appendChild(box);
    (document.body || document.documentElement).appendChild(wrap);
  }
  window.ksAdConfirm = ksAdConfirm;
  if (isKS()) {
    var nativeConfirm = window.confirm;
    function wrapKsNav() {
      var obj = window.ks;
      if (!obj || typeof obj.navigateTo !== 'function' || obj.__ksAdNavWrapped) return;
      try {
        obj.__ksAdNavWrapped = true;
        var origNav = obj.navigateTo;
        obj.navigateTo = function (opts) {
          if (opts && /rewarded/i.test(String(opts.url || ''))) {
            ksAdConfirm(null, function () { origNav.call(obj, opts); });
            return;
          }
          return origNav.apply(obj, arguments);
        };
      } catch (e) { /* 若不可写则保留原逻辑 */ }
    }
    wrapKsNav();
    window.alert = function (msg) { ksToast(msg); };
    window.confirm = function (msg) {
      // 广告播放前告知：不弹原生 confirm（避免网址头），改由 ks.navigateTo 拦截弹出页面内常驻确认框
      if (/广告/.test(String(msg))) { wrapKsNav(); return true; }
      return nativeConfirm.call(window, msg);
    };
  }
})();

/**
 * Utility functions for LetMeTryAI application
 * Provides logging, key-value storage, configuration management, and fireworks functionality
 */

// Default timestamp for data expiration (2124)
const TIMESTAMP_2124 = 4866674732;

/**
 * MySQL API Mock Handler
 * Provides fallback mock responses when the real MySQL API is unavailable (e.g., ERR_CONNECTION_RESET)
 * Enable by setting window.ENABLE_MYSQL_MOCK = true or via URL parameter ?mock=true
 */
const MySQLMock = (function() {
    // Mock database storage
    const mockData = {
        handsome_images: [
            { id: 1, image_url: 'https://eb118-file.cdn.bcebos.com/upload/9964eb0b8c3948dcb33d2f74a7f6d0fe_1290242714.png', created_at: new Date().toISOString(), view_count: 0 },
            { id: 2, image_url: 'https://eb118-file.cdn.bcebos.com/upload/9964eb0b8c3948dcb33d2f74a7f6d0fe_1290242714.png', created_at: new Date().toISOString(), view_count: 0 }
        ],
        beauty_images: [
            { id: 1, image_url: 'https://eb118-file.cdn.bcebos.com/upload/9964eb0b8c3948dcb33d2f74a7f6d0fe_1290242714.png', created_at: new Date().toISOString(), view_count: 0 },
            { id: 2, image_url: 'https://eb118-file.cdn.bcebos.com/upload/9964eb0b8c3948dcb33d2f74a7f6d0fe_1290242714.png', created_at: new Date().toISOString(), view_count: 0 }
        ]
    };

    function isEnabled() {
        if (typeof window === 'undefined') return false;
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('mock') === 'true') return true;
        return window.ENABLE_MYSQL_MOCK === true;
    }

    function parseSelectQuery(sql) {
        const match = sql.match(/SELECT\s+.+?\s+FROM\s+(\w+)/i);
        if (!match) return null;
        const table = match[1];
        const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
        const offsetMatch = sql.match(/OFFSET\s+(\d+)/i);
        return {
            table,
            limit: limitMatch ? parseInt(limitMatch[1]) : 100,
            offset: offsetMatch ? parseInt(offsetMatch[1]) : 0
        };
    }

    function handleSelect(sql) {
        const query = parseSelectQuery(sql);
        if (!query || !mockData[query.table]) return [];
        const data = mockData[query.table];
        return data.slice(query.offset, query.offset + query.limit);
    }

    function handleUpdate(sql) {
        return { affectedRows: 1, changedRows: 1 };
    }

    function handleInsert(sql) {
        return { insertId: 1, affectedRows: 1 };
    }

    function handleDelete(sql) {
        return { affectedRows: 1 };
    }

    async function execute(sql, params) {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (sql.match(/SELECT/i)) return handleSelect(sql);
        if (sql.match(/UPDATE/i)) return handleUpdate(sql);
        if (sql.match(/INSERT/i)) return handleInsert(sql);
        if (sql.match(/DELETE/i)) return handleDelete(sql);
        return [];
    }

    return {
        isEnabled,
        execute
    };
})();

/**
 * Wrapped fetch for MySQL API with fallback to mock on connection errors
 * @param {string} url - API endpoint URL
 * @param {Object} options - Fetch options including body with sql and params
 * @returns {Promise<Response>} Fetch response
 */
async function fetchMySQLWithMock(url, options) {
    try {
        const response = await fetch(url, options);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return response;
    } catch (error) {
        // Check if it's a connection reset or network error
        if (error.message.includes('ERR_CONNECTION_RESET') || 
            error.message.includes('Failed to fetch') ||
            error.message.includes('Network error') ||
            error instanceof TypeError) {
            
            console.warn(`MySQL API connection error: ${error.message}. Using mock data for testing.`);
            
            if (!MySQLMock.isEnabled()) {
                throw error;
            }

            let sql = '';
            let params = [];
            try {
                const body = JSON.parse(options.body);
                sql = body.sql || '';
                params = body.params || [];
            } catch (e) {
                console.warn('Could not parse request body', e);
            }

            const mockResult = await MySQLMock.execute(sql, params);
            return new Response(JSON.stringify(mockResult), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        throw error;
    }
}

/**
 * Logs a message to the console
 * @param {string|Object} message - The message to log
 */
function log(message) {
  if (typeof message === 'object') {
    console.log(JSON.stringify(message, null, 2));
  } else {
    console.log(message);
  }
}

/**
 * Updates a key-value pair in the remote storage
 * @param {string} key - The storage key
 * @param {any} value - The value to store
 * @param {string} [sortKey='None'] - Optional sort key for organization
 * @param {number} [expireAt=TIMESTAMP_2124] - Expiration timestamp
 * @returns {Promise<Object>} Promise that resolves with the response data
 */
async function updateKeyValueStore(key, value, sortKey = 'None', expireAt = TIMESTAMP_2124) {
  if (!key || typeof key !== 'string') {
    throw new Error('Key must be a non-empty string');
  }

  log(`updateKeyValueStore with key: ${key}`);
  log(`updateKeyValueStore with value: ${value}`);

  try {
    const response = await fetch("https://rlyhccdr2g.execute-api.us-west-2.amazonaws.com/default/keyValueStore", {
      method: "POST",
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        key,
        sortKey,
        value,
        expireAt
      })
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    log(`updateKeyValueStore success for key: ${key}`);
    return data;
  } catch (error) {
    log(`Error updating key-value store: ${error.message}`);
    throw error;
  }
}

/**
 * Reads a value from the remote key-value storage
 * @param {string} key - The storage key to read
 * @param {Function} callback - Callback function to handle the result
 * @param {string} [sortKey='None'] - Optional sort key for organization
 */
function readKeyValueStore(key, callback, sortKey = 'None') {
  if (!key || typeof key !== 'string') {
    callback(null);
    return;
  }

  if (typeof callback !== 'function') {
    throw new Error('Callback must be a function');
  }

  console.log(`readKeyValueStore for key=${key} sortKey=${sortKey}`);

  const url = `https://rlyhccdr2g.execute-api.us-west-2.amazonaws.com/default/keyValueStore?key=${encodeURIComponent(key)}&sortKey=${encodeURIComponent(sortKey)}`;

  fetch(url, {
      method: "GET"
  })
  .then(response => {
      if (!response.ok) {
          throw new Error(`Network response was not ok: ${response.statusText}`);
      }
      return response.json();
  })
  .then(data => {
      console.log(data);
      callback(data.value);
  })
  .catch(error => {
      console.error('Error in readKeyValueStore:', error);
      callback(null);
  });
}


/**
 * Updates a configuration value in storage
 * @param {string} configName - The configuration key name
 * @param {any} configValue - The configuration value to store
 */
function updateConfig(configName, configValue) {
    if (!configName || typeof configName !== 'string') {
        console.error('Configuration name must be a non-empty string');
        return;
    }

    const key = configName;
    const jsonValue = JSON.stringify(configValue);
    console.log("update config for key:", key, "value:", jsonValue);
    
    // Note: updateKeyValueStore is now async but this function maintains backward compatibility
    updateKeyValueStore(key, jsonValue).catch(error => {
        console.error('Error updating config:', error);
    });
}

/**
 * Retrieves a configuration value from storage
 * @param {string} configName - The configuration key name
 * @param {Function} callback - Callback function to handle the result
 */
function getConfig(configName, callback) {
    if (!configName || typeof configName !== 'string') {
        console.error('Configuration name must be a non-empty string');
        if (typeof callback === 'function') {
            callback(null);
        }
        return;
    }

    if (typeof callback !== 'function') {
        console.error('Callback must be a function');
        return;
    }

    console.log("get config for key:", configName);
    
    readKeyValueStore(configName, (config) => {
        if (config === null || config === undefined) {
            console.log("config not found for key:", configName);
            callback(null);
            return;
        }

        try {
            const jsonConfig = JSON.parse(config);
            console.log("get config:", jsonConfig);
            callback(jsonConfig);
        } catch (err) {
            console.log("error parsing config:", err);
            callback(null);
        }
    });
}

/**
 * Uploads firework data to the remote storage
 * @param {string} fireworkId - Unique identifier for the firework
 * @param {string} fireworkType - Type/category of the firework
 * @param {number} x - X coordinate position
 * @param {number} y - Y coordinate position
 * @param {string} fireworkString - Display string for the firework
 */
function uploadFirework(fireworkId, fireworkType, x, y, fireworkString) {
    // Input validation
    if (!fireworkId || typeof fireworkId !== 'string') {
        console.error('Firework ID must be a non-empty string');
        return;
    }

    if (typeof x !== 'number' || typeof y !== 'number') {
        console.error('Coordinates x and y must be numbers');
        return;
    }

    const fireworkData = {
        id: fireworkId,
        type: fireworkType || 'default',
        x: x,
        y: y,
        string: fireworkString || '',
        timestamp: Date.now()
    };
    
    // Set expiration to 1 hour from now
    const oneHourLater = Math.floor(Date.now() / 1000) + 3600;
    
    updateKeyValueStore(
        'firework', 
        JSON.stringify(fireworkData), 
        fireworkId, 
        oneHourLater
    ).catch(error => {
        console.error('Error uploading firework:', error);
    });
}

/**
 * Downloads all firework data from remote storage
 * @param {Function} callback - Callback function to handle the fireworks data array
 */
function downloadFireworks(callback) {
    if (typeof callback !== 'function') {
        console.error('Callback must be a function');
        return;
    }

    readKeyValueStore('firework', (rawdata) => {
        if (!rawdata) {
            console.log('No fireworks data found');
            callback([]);
            return;
        }

        try {
            const data = JSON.parse(rawdata);
            
            if (Array.isArray(data)) {
                // Handle array of fireworks
                const fireworksData = data.map(item => {
                    try {
                        return typeof item.value === 'string' ? JSON.parse(item.value) : item.value;
                    } catch (parseError) {
                        console.warn('Error parsing individual firework item:', parseError);
                        return null;
                    }
                }).filter(item => item !== null); // Remove failed parsing attempts
                
                console.log('Downloaded fireworks:', fireworksData);
                callback(fireworksData);
            } else {
                // Handle single firework data
                console.log('Downloaded single firework:', data);
                const fireworkData = typeof data === 'string' ? JSON.parse(data) : data;
                callback([fireworkData]);
            }
        } catch (err) {
            console.error('Error parsing fireworks data:', err);
            callback([]);
        }
    }, '*');
}
