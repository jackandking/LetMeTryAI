/* 快手 WebView 通用存图桥（E16 跨线存图底座）
 * WebView 里 a.download 与 canvas 长按均不可用；唯一真机验证可靠的路径是
 * 把图片上传到服务器拿 https URL，再 ks.navigateTo 到小程序原生
 * /pages/save-image/save-image，由原生 downloadFile + saveImageToPhotosAlbum
 * 落相册（全失败降级 ks.previewImage 长按）。
 */
(function (global) {
    var UPLOAD_API = 'https://letmetry.cn/image/upload';
    var SAVE_PAGE = '/pages/save-image/save-image';
    var CDN_ORIGIN = 'https://letmetry.cn';

    function isKs() {
        return typeof global.ks !== 'undefined' && typeof global.ks.navigateTo === 'function';
    }

    function toAbsoluteUrl(path) {
        if (!path) return null;
        if (/^https?:\/\//i.test(path)) return path;
        return CDN_ORIGIN + (path.charAt(0) === '/' ? '' : '/') + path;
    }

    function extractUrl(json) {
        if (!json) return null;
        var candidates = [
            json.url, json.path,
            json.data && json.data.url, json.data && json.data.path
        ];
        for (var i = 0; i < candidates.length; i++) {
            if (candidates[i]) return toAbsoluteUrl(candidates[i]);
        }
        return null;
    }

    function uploadDataUrl(dataUrl, filename) {
        return fetch(dataUrl)
            .then(function (r) {
                if (!r.ok) throw new Error('dataUrl decode fail');
                return r.blob();
            })
            .then(function (blob) {
                var fd = new FormData();
                fd.append('file', new File([blob], filename || ('poster-' + Date.now() + '.png'), {
                    type: blob.type || 'image/png'
                }));
                return fetch(UPLOAD_API, { method: 'POST', body: fd });
            })
            .then(function (r) {
                if (!r.ok) throw new Error('upload HTTP ' + r.status);
                return r.json();
            })
            .then(function (json) {
                var url = extractUrl(json);
                if (!url) throw new Error('upload returned no url');
                return url;
            });
    }

    function showFallback(dataUrl) {
        var box = document.getElementById('__poster_save_fallback');
        if (!box) {
            box = document.createElement('div');
            box.id = '__poster_save_fallback';
            box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.86);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;';
            box.innerHTML = '<div style="color:#fff;font-size:15px;margin-bottom:12px;text-align:center">自动保存未成功<br>长按下方图片 → 保存到相册</div>' +
                '<img alt="长按保存" style="max-width:100%;max-height:70vh;border-radius:10px;display:block">' +
                '<button type="button" style="margin-top:14px;padding:10px 24px;font-size:15px;border:none;border-radius:20px;background:#fff;color:#333">关闭</button>';
            box.querySelector('button').onclick = function () { box.style.display = 'none'; };
            box.onclick = function (e) { if (e.target === box) box.style.display = 'none'; };
            document.body.appendChild(box);
        }
        box.querySelector('img').src = dataUrl;
        box.style.display = 'flex';
    }

    /**
     * @param {string} imageSource data:image/... 或 https://...
     * @param {object} opts {filename, onStatus, onFallback, track}
     * @returns {Promise<boolean>}
     */
    function saveToAlbum(imageSource, opts) {
        opts = opts || {};
        var onStatus = opts.onStatus || function () {};
        var onFallback = opts.onFallback || showFallback;
        var track = opts.track || function () {};
        if (!imageSource) return Promise.resolve(false);

        if (!isKs()) {
            var a = document.createElement('a');
            a.href = imageSource;
            a.download = opts.filename || ('poster-' + Date.now() + '.png');
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            track('save_success', 'browser');
            return Promise.resolve(true);
        }

        var ready = /^https?:\/\//i.test(imageSource)
            ? Promise.resolve(imageSource)
            : uploadDataUrl(imageSource, opts.filename);

        onStatus('正在准备图片…');
        return ready.then(function (imageUrl) {
            var returnUrl = global.location.href;
            var url = SAVE_PAGE + '?imageUrl=' + encodeURIComponent(imageUrl) +
                '&returnUrl=' + encodeURIComponent(returnUrl);
            track('save_native_open');
            onStatus('正在打开相册保存…');
            return new Promise(function (resolve) {
                try {
                    global.ks.navigateTo({
                        url: url,
                        success: function () { track('save_navigate_ok'); resolve(true); },
                        fail: function (e) {
                            track('save_navigate_fail');
                            onStatus('自动保存未成功，请长按保存');
                            onFallback(imageSource);
                            resolve(false);
                        }
                    });
                } catch (e) {
                    track('save_navigate_fail');
                    onStatus('自动保存未成功，请长按保存');
                    onFallback(imageSource);
                    resolve(false);
                }
            });
        }).catch(function (err) {
            track('save_failed', String(err && err.message || err).slice(0, 60));
            onStatus('自动保存未成功，请长按保存');
            onFallback(imageSource);
            return false;
        });
    }

    global.PosterSaver = {
        isKs: isKs,
        uploadDataUrl: uploadDataUrl,
        saveToAlbum: saveToAlbum
    };
})(typeof window !== 'undefined' ? window : globalThis);
