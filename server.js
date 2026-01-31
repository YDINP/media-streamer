const express = require('express');
const fs = require('fs');
const path = require('path');
const mime = require('mime-types');
const multer = require('multer');
const archiver = require('archiver');
const QRCode = require('qrcode');
const { exec } = require('child_process');

const app = express();
app.set('trust proxy', true);
const PORT = 3456;
const CONFIG_FILE = path.join(__dirname, 'config.json');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const COMMENTS_FILE = path.join(__dirname, 'comments.json');
const FAVORITES_FILE = path.join(__dirname, 'favorites.json');
const THUMBNAILS_DIR = path.join(__dirname, 'thumbnails');

// Ensure directories exist
[UPLOADS_DIR, THUMBNAILS_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Configure multer
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const today = new Date().toISOString().split('T')[0];
        const uploadPath = path.join(UPLOADS_DIR, today);
        if (!fs.existsSync(uploadPath)) fs.mkdirSync(uploadPath, { recursive: true });
        cb(null, uploadPath);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        const name = path.basename(file.originalname, ext);
        cb(null, name + '-' + uniqueSuffix + ext);
    }
});

const ALLOWED_EXTENSIONS = /\.(jpg|jpeg|png|gif|webp|bmp|svg|mp4|webm|mkv|avi|mov|wmv|flv|m4v|mp3|wav|ogg|m4a|flac|aac|txt|md|json|log|csv)$/i;

const upload = multer({
    storage,
    limits: { fileSize: 500 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (ALLOWED_EXTENSIONS.test(file.originalname)) cb(null, true);
        else cb(new Error('File type not allowed'), false);
    }
});

// Data helpers
function loadJSON(file, defaultVal = {}) {
    try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : defaultVal; }
    catch { return defaultVal; }
}
function saveJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2)); }

const loadConfig = () => loadJSON(CONFIG_FILE, { folders: [] });
const saveConfig = (c) => saveJSON(CONFIG_FILE, c);
const loadComments = () => loadJSON(COMMENTS_FILE, {});
const saveComments = (c) => saveJSON(COMMENTS_FILE, c);
const loadFavorites = () => loadJSON(FAVORITES_FILE, { items: [] });
const saveFavorites = (f) => saveJSON(FAVORITES_FILE, f);

const MEDIA_EXTENSIONS = {
    image: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.ico'],
    video: ['.mp4', '.webm', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.m4v'],
    audio: ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'],
    text: ['.txt', '.md', '.json', '.log', '.csv']
};

function getMediaType(ext) {
    ext = ext.toLowerCase();
    if (MEDIA_EXTENSIONS.image.includes(ext)) return 'image';
    if (MEDIA_EXTENSIONS.video.includes(ext)) return 'video';
    if (MEDIA_EXTENSIONS.audio.includes(ext)) return 'audio';
    if (MEDIA_EXTENSIONS.text.includes(ext)) return 'text';
    return null;
}

function isAdmin(req) {
    const fwd = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'];
    if (fwd) return false;
    const ip = req.ip || req.connection?.remoteAddress || '';
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
    if (bytes < 1024*1024*1024) return (bytes/1024/1024).toFixed(1) + ' MB';
    return (bytes/1024/1024/1024).toFixed(2) + ' GB';
}

// ==================== API ENDPOINTS ====================

app.get('/api/admin', (req, res) => res.json({ isAdmin: isAdmin(req) }));

app.get('/api/folders', (req, res) => res.json(loadConfig().folders));

app.post('/api/folders', express.json(), (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Admin required' });
    const { path: fp, name } = req.body;
    if (!fp || !fs.existsSync(fp)) return res.status(400).json({ error: 'Invalid path' });
    const config = loadConfig();
    const id = Date.now().toString(36);
    config.folders.push({ id, name: name || path.basename(fp), path: fp });
    saveConfig(config);
    res.json({ success: true, id });
});

app.delete('/api/folders/:id', (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Admin required' });
    const config = loadConfig();
    config.folders = config.folders.filter(f => f.id !== req.params.id);
    saveConfig(config);
    res.json({ success: true });
});

// Upload APIs
app.post('/api/upload', upload.array('files', 20), (req, res) => {
    if (!req.files?.length) return res.status(400).json({ error: 'No files' });
    res.json({ success: true, files: req.files.map(f => ({ name: f.filename, originalName: f.originalname, size: f.size })) });
});

app.get('/api/uploads', (req, res) => {
    if (!fs.existsSync(UPLOADS_DIR)) return res.json({ folders: [] });
    const folders = fs.readdirSync(UPLOADS_DIR)
        .filter(n => fs.statSync(path.join(UPLOADS_DIR, n)).isDirectory())
        .sort((a, b) => b.localeCompare(a));
    res.json({ folders });
});

app.get('/api/uploads/:date', (req, res) => {
    const folderPath = path.join(UPLOADS_DIR, req.params.date);
    if (!folderPath.startsWith(UPLOADS_DIR)) return res.status(403).json({ error: 'Access denied' });
    if (!fs.existsSync(folderPath)) return res.status(404).json({ error: 'Not found' });
    const items = fs.readdirSync(folderPath).map(name => {
        try {
            const stat = fs.statSync(path.join(folderPath, name));
            const ext = path.extname(name);
            return { name, size: stat.size, mediaType: getMediaType(ext), ext: ext.toLowerCase(), mtime: stat.mtime };
        } catch { return null; }
    }).filter(Boolean);
    items.sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
    res.json({ date: req.params.date, items });
});

app.delete('/api/uploads/:date/:filename', (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Admin required' });
    const fp = path.join(UPLOADS_DIR, req.params.date, req.params.filename);
    if (!fp.startsWith(UPLOADS_DIR) || !fs.existsSync(fp)) return res.status(404).json({ error: 'Not found' });
    fs.unlinkSync(fp);
    res.json({ success: true });
});

// Comment APIs
app.get('/api/comments/:fileId', (req, res) => {
    const comments = loadComments();
    res.json({ comments: comments[decodeURIComponent(req.params.fileId)] || [] });
});

app.post('/api/comments', express.json(), (req, res) => {
    const { fileId, name, text } = req.body;
    if (!fileId || !name || !text) return res.status(400).json({ error: 'Missing fields' });
    if (name.length > 50 || text.length > 500) return res.status(400).json({ error: 'Too long' });
    const comments = loadComments();
    if (!comments[fileId]) comments[fileId] = [];
    const comment = { id: Date.now().toString(36) + Math.random().toString(36).substr(2, 5), name: name.trim(), text: text.trim(), time: new Date().toISOString() };
    comments[fileId].push(comment);
    saveComments(comments);
    res.json({ success: true, comment });
});

app.delete('/api/comments/:fileId/:commentId', (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Admin required' });
    const fileId = decodeURIComponent(req.params.fileId);
    const comments = loadComments();
    if (comments[fileId]) comments[fileId] = comments[fileId].filter(c => c.id !== req.params.commentId);
    saveComments(comments);
    res.json({ success: true });
});

// Favorites APIs
app.get('/api/favorites', (req, res) => res.json(loadFavorites()));

app.post('/api/favorites', express.json(), (req, res) => {
    const { fileId, name, url, mediaType } = req.body;
    if (!fileId) return res.status(400).json({ error: 'Missing fileId' });
    const favs = loadFavorites();
    if (!favs.items.find(f => f.fileId === fileId)) {
        favs.items.push({ fileId, name, url, mediaType, addedAt: new Date().toISOString() });
        saveFavorites(favs);
    }
    res.json({ success: true });
});

app.delete('/api/favorites/:fileId', (req, res) => {
    const fileId = decodeURIComponent(req.params.fileId);
    const favs = loadFavorites();
    favs.items = favs.items.filter(f => f.fileId !== fileId);
    saveFavorites(favs);
    res.json({ success: true });
});

// Browse API
app.get('/api/browse/:folderId', (req, res) => {
    const folder = loadConfig().folders.find(f => f.id === req.params.folderId);
    if (!folder) return res.status(404).json({ error: 'Not found' });
    const subPath = req.query.path || '';
    const fullPath = path.join(folder.path, subPath);
    if (!fullPath.startsWith(folder.path)) return res.status(403).json({ error: 'Access denied' });
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Not found' });
    const items = fs.readdirSync(fullPath).map(name => {
        try {
            const stat = fs.statSync(path.join(fullPath, name));
            const ext = path.extname(name);
            return { name, isDir: stat.isDirectory(), size: stat.size, mediaType: stat.isDirectory() ? null : getMediaType(ext), ext: ext.toLowerCase(), mtime: stat.mtime };
        } catch { return null; }
    }).filter(Boolean);
    items.sort((a, b) => { if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; return a.name.localeCompare(b.name); });
    res.json({ currentPath: subPath, parentPath: subPath ? path.dirname(subPath) : null, items });
});

// Create folder API (admin)
app.post('/api/create-folder', express.json(), (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Admin required' });
    const { parentDate, folderName } = req.body;
    if (!folderName || /[<>:"/\\|?*]/.test(folderName)) return res.status(400).json({ error: 'Invalid name' });
    const targetDir = parentDate ? path.join(UPLOADS_DIR, parentDate, folderName) : path.join(UPLOADS_DIR, folderName);
    if (!targetDir.startsWith(UPLOADS_DIR)) return res.status(403).json({ error: 'Access denied' });
    if (fs.existsSync(targetDir)) return res.status(400).json({ error: 'Already exists' });
    fs.mkdirSync(targetDir, { recursive: true });
    res.json({ success: true });
});

// Disk usage API
app.get('/api/disk-usage', (req, res) => {
    try {
        let totalSize = 0;
        const walkDir = (dir) => {
            if (!fs.existsSync(dir)) return;
            fs.readdirSync(dir).forEach(file => {
                const fp = path.join(dir, file);
                try {
                    const stat = fs.statSync(fp);
                    if (stat.isDirectory()) walkDir(fp);
                    else totalSize += stat.size;
                } catch {}
            });
        };
        walkDir(UPLOADS_DIR);
        res.json({ used: totalSize, usedFormatted: formatSize(totalSize) });
    } catch { res.json({ used: 0, usedFormatted: '0 B' }); }
});

// QR Code API
app.get('/api/qrcode', async (req, res) => {
    const url = req.query.url;
    if (!url) return res.status(400).json({ error: 'Missing url' });
    try {
        const qr = await QRCode.toDataURL(url, { width: 256, margin: 2 });
        res.json({ qrcode: qr });
    } catch { res.status(500).json({ error: 'QR generation failed' }); }
});

// ZIP download API
app.post('/api/download-zip', express.json(), (req, res) => {
    const { files, source } = req.body; // files: [{path, name}], source: 'browse' | 'upload'
    if (!files?.length) return res.status(400).json({ error: 'No files' });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename=download.zip');

    const archive = archiver('zip', { zlib: { level: 5 } });
    archive.on('error', err => res.status(500).send({ error: err.message }));
    archive.pipe(res);

    files.forEach(f => {
        let fp;
        if (source === 'upload') {
            fp = path.join(UPLOADS_DIR, f.path);
        } else {
            const folder = loadConfig().folders.find(x => x.id === f.folderId);
            if (folder) fp = path.join(folder.path, f.path);
        }
        if (fp && fp.startsWith(source === 'upload' ? UPLOADS_DIR : loadConfig().folders.find(x => x.id === f.folderId)?.path || '') && fs.existsSync(fp)) {
            archive.file(fp, { name: f.name || path.basename(fp) });
        }
    });

    archive.finalize();
});

// Video thumbnail API
app.get('/api/video-thumbnail/:folderId/*', (req, res) => {
    const folder = loadConfig().folders.find(f => f.id === req.params.folderId);
    if (!folder) return res.status(404).send('Not found');
    const videoPath = path.join(folder.path, req.params[0]);
    if (!videoPath.startsWith(folder.path) || !fs.existsSync(videoPath)) return res.status(404).send('Not found');

    const thumbName = Buffer.from(videoPath).toString('base64').replace(/[/+=]/g, '_') + '.jpg';
    const thumbPath = path.join(THUMBNAILS_DIR, thumbName);

    if (fs.existsSync(thumbPath)) return res.sendFile(thumbPath);

    // Try ffmpeg
    exec(`ffmpeg -i "${videoPath}" -ss 00:00:01 -vframes 1 -vf "scale=320:-1" "${thumbPath}" -y`, (err) => {
        if (err || !fs.existsSync(thumbPath)) return res.status(404).send('No thumbnail');
        res.sendFile(thumbPath);
    });
});

app.get('/api/video-thumbnail-upload/:date/*', (req, res) => {
    const videoPath = path.join(UPLOADS_DIR, req.params.date, req.params[0]);
    if (!videoPath.startsWith(UPLOADS_DIR) || !fs.existsSync(videoPath)) return res.status(404).send('Not found');

    const thumbName = Buffer.from(videoPath).toString('base64').replace(/[/+=]/g, '_') + '.jpg';
    const thumbPath = path.join(THUMBNAILS_DIR, thumbName);

    if (fs.existsSync(thumbPath)) return res.sendFile(thumbPath);

    exec(`ffmpeg -i "${videoPath}" -ss 00:00:01 -vframes 1 -vf "scale=320:-1" "${thumbPath}" -y`, (err) => {
        if (err || !fs.existsSync(thumbPath)) return res.status(404).send('No thumbnail');
        res.sendFile(thumbPath);
    });
});

// Download endpoints
app.get('/download/:folderId/*', (req, res) => {
    const folder = loadConfig().folders.find(f => f.id === req.params.folderId);
    if (!folder) return res.status(404).send('Not found');
    const fp = path.join(folder.path, req.params[0]);
    if (!fp.startsWith(folder.path) || !fs.existsSync(fp)) return res.status(404).send('Not found');
    const fileName = path.basename(fp);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Type', 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
});

app.get('/download-upload/:date/*', (req, res) => {
    const fp = path.join(UPLOADS_DIR, req.params.date, req.params[0]);
    if (!fp.startsWith(UPLOADS_DIR) || !fs.existsSync(fp)) return res.status(404).send('Not found');
    const fileName = path.basename(fp);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Content-Type', 'application/octet-stream');
    fs.createReadStream(fp).pipe(res);
});

// Stream endpoints
app.get('/stream/:folderId/*', (req, res) => {
    const folder = loadConfig().folders.find(f => f.id === req.params.folderId);
    if (!folder) return res.status(404).send('Not found');
    const fp = path.join(folder.path, req.params[0]);
    if (!fp.startsWith(folder.path) || !fs.existsSync(fp)) return res.status(404).send('Not found');
    streamFile(fp, req, res);
});

app.get('/uploads/:date/*', (req, res) => {
    const fp = path.join(UPLOADS_DIR, req.params.date, req.params[0]);
    if (!fp.startsWith(UPLOADS_DIR) || !fs.existsSync(fp)) return res.status(404).send('Not found');
    streamFile(fp, req, res);
});

function streamFile(fp, req, res) {
    const stat = fs.statSync(fp);
    const fileSize = stat.size;
    const mimeType = mime.lookup(fp) || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${fileSize}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': mimeType });
        fs.createReadStream(fp, { start, end }).pipe(res);
    } else {
        res.writeHead(200, { 'Content-Length': fileSize, 'Content-Type': mimeType });
        fs.createReadStream(fp).pipe(res);
    }
}

// Serve UI
app.get('/', (req, res) => res.send(getHTML()));

function getHTML() {
    return `<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Media Streamer v2.0</title>
    <style>
        :root {
            --bg-primary: #1a1a2e;
            --bg-secondary: #16213e;
            --bg-tertiary: #0f3460;
            --text-primary: #eee;
            --text-secondary: #888;
            --accent: #00d4ff;
            --accent-hover: #00b8d9;
            --danger: #ff6b6b;
        }
        .light-theme {
            --bg-primary: #f5f5f5;
            --bg-secondary: #fff;
            --bg-tertiary: #e8e8e8;
            --text-primary: #333;
            --text-secondary: #666;
        }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: var(--bg-primary); color: var(--text-primary); min-height: 100vh; transition: background 0.3s, color 0.3s; }
        .container { max-width: 1600px; margin: 0 auto; padding: 20px; }

        /* Header */
        .header { display: flex; align-items: center; gap: 16px; margin-bottom: 20px; flex-wrap: wrap; }
        .header h1 { color: var(--accent); flex: 1; }
        .header-controls { display: flex; gap: 8px; align-items: center; }
        .icon-btn { background: var(--bg-tertiary); border: none; color: var(--accent); padding: 8px 12px; border-radius: 8px; cursor: pointer; font-size: 16px; }
        .icon-btn:hover { background: var(--bg-secondary); }

        /* Tabs */
        .tabs { display: flex; gap: 8px; margin-bottom: 20px; flex-wrap: wrap; }
        .tab { padding: 10px 20px; border: none; border-radius: 8px; background: var(--bg-secondary); color: var(--text-secondary); cursor: pointer; font-size: 14px; }
        .tab:hover { background: var(--bg-tertiary); }
        .tab.active { background: var(--accent); color: #000; font-weight: bold; }

        /* Layout */
        .layout { display: flex; gap: 20px; }
        .sidebar { width: 300px; flex-shrink: 0; }
        .main { flex: 1; min-width: 0; }

        .panel { background: var(--bg-secondary); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
        .panel h2 { font-size: 14px; color: var(--text-secondary); margin-bottom: 12px; text-transform: uppercase; }

        /* Controls bar */
        .controls-bar { display: flex; gap: 10px; align-items: center; margin-bottom: 16px; flex-wrap: wrap; }
        .search-input { flex: 1; min-width: 150px; padding: 10px 14px; border: none; border-radius: 8px; background: var(--bg-tertiary); color: var(--text-primary); font-size: 14px; }
        .search-input::placeholder { color: var(--text-secondary); }
        .control-select { padding: 10px; border: none; border-radius: 8px; background: var(--bg-tertiary); color: var(--text-primary); font-size: 13px; cursor: pointer; }
        .size-slider { width: 100px; accent-color: var(--accent); }

        /* Folder dropdown */
        .folder-select { width: 100%; padding: 12px 16px; border: none; border-radius: 8px; background: var(--bg-tertiary); color: var(--text-primary); font-size: 15px; cursor: pointer; }

        /* Folder management */
        .folder-manage { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--bg-tertiary); }
        .folder-manage h3 { font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
        .folder-list-mini { max-height: 150px; overflow-y: auto; margin-bottom: 12px; }
        .folder-mini-item { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px; font-size: 12px; color: var(--text-secondary); border-radius: 4px; }
        .folder-mini-item:hover { background: var(--bg-tertiary); }
        .folder-mini-item .delete { color: var(--danger); cursor: pointer; padding: 2px 6px; }

        .add-folder { display: flex; gap: 8px; }
        .add-folder input { flex: 1; padding: 8px 12px; border: none; border-radius: 6px; background: var(--bg-tertiary); color: var(--text-primary); font-size: 13px; }
        .add-folder button { padding: 8px 16px; border: none; border-radius: 6px; background: var(--accent); color: #000; cursor: pointer; font-weight: bold; }

        /* Breadcrumb */
        .breadcrumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .breadcrumb a { color: var(--accent); text-decoration: none; }
        .breadcrumb span { color: var(--text-secondary); }

        /* File grid & list */
        .file-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--thumb-size, 180px), 1fr)); gap: 16px; }
        .file-grid.list-view { display: flex; flex-direction: column; gap: 4px; }
        .file-item { background: var(--bg-secondary); border-radius: 12px; overflow: hidden; cursor: pointer; transition: transform 0.2s; position: relative; }
        .file-item:hover { transform: translateY(-4px); }
        .file-item.selected { outline: 3px solid var(--accent); }
        .file-thumb { aspect-ratio: 1; background: var(--bg-tertiary); display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; }
        .file-thumb img, .file-thumb video { width: 100%; height: 100%; object-fit: cover; }
        .file-thumb .icon { font-size: 48px; }
        .file-name { padding: 10px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .file-checkbox { position: absolute; top: 8px; left: 8px; width: 20px; height: 20px; accent-color: var(--accent); display: none; }
        .select-mode .file-checkbox { display: block; }
        .file-star { position: absolute; top: 8px; right: 8px; font-size: 20px; cursor: pointer; opacity: 0.5; }
        .file-star:hover, .file-star.active { opacity: 1; }

        /* List view item */
        .list-view .file-item { display: flex; align-items: center; border-radius: 8px; padding: 8px 12px; }
        .list-view .file-item:hover { transform: none; background: var(--bg-tertiary); }
        .list-view .file-thumb { width: 40px; height: 40px; aspect-ratio: auto; border-radius: 6px; flex-shrink: 0; margin-right: 12px; }
        .list-view .file-thumb .icon { font-size: 24px; }
        .list-view .file-name { flex: 1; padding: 0; }
        .list-view .file-meta { display: flex; gap: 20px; color: var(--text-secondary); font-size: 12px; }

        /* Viewer */
        .viewer { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.95); z-index: 1000; }
        .viewer.active { display: flex; align-items: center; justify-content: center; }
        .viewer-close { position: absolute; top: 20px; right: 20px; font-size: 32px; color: #fff; cursor: pointer; z-index: 1001; }
        .viewer-controls { position: absolute; top: 20px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; z-index: 1001; }
        .viewer-btn { background: var(--bg-secondary); border: none; color: var(--accent); padding: 8px 12px; border-radius: 8px; cursor: pointer; font-size: 14px; }
        .viewer-btn:hover { background: var(--bg-tertiary); }
        .viewer-btn.active { background: var(--accent); color: #000; }
        .viewer-content { max-width: calc(100% - 340px); max-height: 100%; display: flex; align-items: center; justify-content: center; }
        .viewer img { max-width: 100%; max-height: 90vh; transition: transform 0.2s; }
        .viewer video, .viewer audio { max-width: 100%; max-height: 90vh; }
        .nav-arrow { position: absolute; top: 50%; transform: translateY(-50%); font-size: 48px; color: #fff; cursor: pointer; padding: 20px; opacity: 0.7; user-select: none; }
        .nav-arrow:hover { opacity: 1; }
        .nav-arrow.prev { left: 10px; }
        .nav-arrow.next { right: 340px; }

        /* Video controls */
        .video-controls { position: absolute; bottom: 80px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; background: rgba(0,0,0,0.7); padding: 8px 12px; border-radius: 8px; z-index: 1001; }
        .speed-select { background: var(--bg-tertiary); border: none; color: var(--text-primary); padding: 6px 10px; border-radius: 4px; }
        .ab-btn { padding: 6px 12px; border: none; border-radius: 4px; cursor: pointer; font-size: 12px; }
        .ab-btn.set { background: var(--accent); color: #000; }
        .ab-btn.unset { background: var(--bg-tertiary); color: var(--text-primary); }

        /* Comment panel */
        .comment-panel { position: absolute; right: 0; top: 0; width: 320px; height: 100%; background: var(--bg-secondary); display: flex; flex-direction: column; }
        .comment-header { padding: 16px; border-bottom: 1px solid var(--bg-tertiary); display: flex; align-items: center; }
        .comment-header h3 { margin: 0; flex: 1; color: var(--accent); font-size: 16px; }
        .comment-toggle { position: absolute; right: 340px; top: 50%; transform: translateY(-50%); background: var(--bg-secondary); color: var(--accent); border: none; padding: 10px 8px; border-radius: 8px 0 0 8px; cursor: pointer; font-size: 14px; z-index: 1002; }
        .comment-list { flex: 1; overflow-y: auto; padding: 12px; }
        .comment-item { background: var(--bg-tertiary); border-radius: 8px; padding: 12px; margin-bottom: 10px; }
        .comment-item-header { display: flex; align-items: center; margin-bottom: 6px; }
        .comment-name { font-weight: bold; color: var(--accent); flex: 1; }
        .comment-time { font-size: 11px; color: var(--text-secondary); }
        .comment-delete { background: none; border: none; color: var(--danger); cursor: pointer; font-size: 14px; padding: 2px 6px; }
        .comment-text { color: var(--text-primary); font-size: 14px; line-height: 1.4; word-break: break-word; }
        .comment-form { padding: 12px; border-top: 1px solid var(--bg-tertiary); }
        .comment-form input, .comment-form textarea { width: 100%; padding: 10px; border: none; border-radius: 6px; background: var(--bg-tertiary); color: var(--text-primary); font-size: 14px; margin-bottom: 8px; }
        .comment-form textarea { resize: none; height: 60px; }
        .comment-form button { width: 100%; padding: 10px; border: none; border-radius: 6px; background: var(--accent); color: #000; font-weight: bold; cursor: pointer; }
        .no-comments { color: var(--text-secondary); text-align: center; padding: 20px; font-size: 14px; }

        /* Text viewer */
        .text-viewer { max-width: 90%; max-height: 90%; background: var(--bg-primary); border-radius: 12px; padding: 20px; overflow: auto; }
        .text-viewer pre { white-space: pre-wrap; word-wrap: break-word; color: var(--text-primary); font-family: 'Consolas', 'Monaco', monospace; font-size: 14px; line-height: 1.5; margin: 0; }

        /* Upload */
        .upload-zone { border: 2px dashed var(--bg-tertiary); border-radius: 12px; padding: 40px; text-align: center; margin-bottom: 20px; cursor: pointer; }
        .upload-zone:hover, .upload-zone.dragover { border-color: var(--accent); background: rgba(0,212,255,0.1); }
        .upload-zone input { display: none; }
        .upload-zone .icon { font-size: 48px; margin-bottom: 10px; }
        .upload-zone p { color: var(--text-secondary); margin-bottom: 10px; }
        .upload-btn { padding: 12px 24px; border: none; border-radius: 8px; background: var(--accent); color: #000; font-weight: bold; cursor: pointer; }
        .upload-progress { margin-top: 20px; }
        .progress-bar { height: 8px; background: var(--bg-tertiary); border-radius: 4px; overflow: hidden; }
        .progress-fill { height: 100%; background: var(--accent); transition: width 0.3s; }
        .upload-status { margin-top: 8px; font-size: 13px; color: var(--text-secondary); }

        /* Date list */
        .upload-dates { margin-bottom: 16px; }
        .date-item { display: flex; align-items: center; padding: 10px; border-radius: 8px; cursor: pointer; margin-bottom: 4px; }
        .date-item:hover { background: var(--bg-tertiary); }
        .date-item.active { background: var(--bg-tertiary); }
        .date-item .icon { margin-right: 10px; }

        /* Disk usage */
        .disk-usage { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--bg-tertiary); }
        .disk-bar { height: 8px; background: var(--bg-tertiary); border-radius: 4px; overflow: hidden; margin: 8px 0; }
        .disk-fill { height: 100%; background: var(--accent); }
        .disk-text { font-size: 12px; color: var(--text-secondary); }

        /* Modal */
        .modal { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.8); z-index: 2000; align-items: center; justify-content: center; }
        .modal.active { display: flex; }
        .modal-content { background: var(--bg-secondary); border-radius: 16px; padding: 24px; max-width: 400px; width: 90%; }
        .modal-content h3 { margin-bottom: 16px; color: var(--accent); }
        .modal-content input { width: 100%; padding: 12px; border: none; border-radius: 8px; background: var(--bg-tertiary); color: var(--text-primary); margin-bottom: 16px; }
        .modal-content img { max-width: 100%; border-radius: 8px; }
        .modal-buttons { display: flex; gap: 8px; justify-content: flex-end; }
        .modal-btn { padding: 10px 20px; border: none; border-radius: 8px; cursor: pointer; }
        .modal-btn.primary { background: var(--accent); color: #000; }
        .modal-btn.secondary { background: var(--bg-tertiary); color: var(--text-primary); }

        /* Selection bar */
        .selection-bar { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: var(--bg-secondary); padding: 12px 20px; border-radius: 12px; display: none; align-items: center; gap: 16px; box-shadow: 0 4px 20px rgba(0,0,0,0.3); z-index: 100; }
        .selection-bar.active { display: flex; }
        .selection-count { color: var(--accent); font-weight: bold; }

        /* Slideshow indicator */
        .slideshow-indicator { position: absolute; top: 70px; left: 50%; transform: translateX(-50%); background: var(--accent); color: #000; padding: 8px 16px; border-radius: 20px; font-size: 14px; font-weight: bold; display: none; z-index: 1001; }
        .slideshow-indicator.active { display: block; }

        @media (max-width: 768px) {
            .layout { flex-direction: column; }
            .sidebar { width: 100%; }
            .file-grid { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); }
            .viewer-content { max-width: 100%; }
            .comment-panel { width: 100%; height: 50%; top: auto; bottom: 0; }
            .nav-arrow.next { right: 10px; }
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>Media Streamer</h1>
            <div class="header-controls">
                <button class="icon-btn" onclick="toggleTheme()" title="Toggle Theme">🌙</button>
                <button class="icon-btn" onclick="showQRModal()" title="QR Code">📱</button>
                <button class="icon-btn" onclick="toggleSelectMode()" title="Select Mode">☑️</button>
            </div>
        </div>

        <div class="tabs">
            <button class="tab active" onclick="switchTab('browse')">Browse</button>
            <button class="tab" onclick="switchTab('uploads')">Uploads</button>
            <button class="tab" onclick="switchTab('favorites')">Favorites</button>
            <button class="tab" onclick="switchTab('history')">History</button>
        </div>

        <!-- BROWSE TAB -->
        <div id="browseTab" class="layout">
            <div class="sidebar">
                <div class="panel">
                    <h2>Select Folder</h2>
                    <select id="folderDropdown" class="folder-select" onchange="onFolderSelect()">
                        <option value="">-- Select a folder --</option>
                    </select>
                    <div id="adminPanel" class="folder-manage" style="display:none;">
                        <h3>Folder Management (Admin)</h3>
                        <div id="folderListMini" class="folder-list-mini"></div>
                        <div class="add-folder">
                            <input type="text" id="newFolderPath" placeholder="C:\\\\path\\\\to\\\\folder">
                            <button onclick="addFolder()">+</button>
                        </div>
                    </div>
                </div>
            </div>
            <div class="main">
                <div class="controls-bar">
                    <input type="text" class="search-input" id="searchInput" placeholder="Search files..." oninput="filterFiles()">
                    <select class="control-select" id="sortSelect" onchange="sortFiles()">
                        <option value="name-asc">Name A-Z</option>
                        <option value="name-desc">Name Z-A</option>
                        <option value="date-desc">Newest</option>
                        <option value="date-asc">Oldest</option>
                        <option value="size-desc">Largest</option>
                        <option value="size-asc">Smallest</option>
                        <option value="type">Type</option>
                    </select>
                    <button class="icon-btn" onclick="toggleView()" title="Toggle View">⊞</button>
                    <input type="range" class="size-slider" id="sizeSlider" min="100" max="300" value="180" oninput="changeThumbSize(this.value)">
                    <button class="icon-btn" onclick="refreshBrowse()">🔄</button>
                </div>
                <div class="breadcrumb" id="breadcrumb"></div>
                <div class="file-grid" id="fileGrid"></div>
            </div>
        </div>

        <!-- UPLOADS TAB -->
        <div id="uploadsTab" class="layout" style="display:none;">
            <div class="sidebar">
                <div class="panel">
                    <h2>Upload Files</h2>
                    <div class="upload-zone" id="uploadZone" onclick="document.getElementById('fileInput').click()">
                        <div class="icon">📤</div>
                        <p>Drag & drop files here</p>
                        <button class="upload-btn">Select Files</button>
                        <input type="file" id="fileInput" multiple>
                    </div>
                    <div class="upload-progress" id="uploadProgress" style="display:none;">
                        <div class="progress-bar"><div class="progress-fill" id="progressFill"></div></div>
                        <div class="upload-status" id="uploadStatus">Uploading...</div>
                    </div>
                </div>
                <div class="panel">
                    <div style="display:flex;align-items:center;margin-bottom:12px;">
                        <h2 style="flex:1;margin:0;">Upload Dates</h2>
                        <button class="icon-btn" onclick="refreshUploads()">🔄</button>
                    </div>
                    <div id="uploadDates" class="upload-dates"></div>
                    <div id="diskUsage" class="disk-usage"></div>
                </div>
            </div>
            <div class="main">
                <div class="controls-bar">
                    <input type="text" class="search-input" id="uploadSearchInput" placeholder="Search uploads..." oninput="filterUploadFiles()">
                    <select class="control-select" id="uploadSortSelect" onchange="sortUploadFiles()">
                        <option value="date-desc">Newest</option>
                        <option value="date-asc">Oldest</option>
                        <option value="name-asc">Name A-Z</option>
                        <option value="size-desc">Largest</option>
                    </select>
                    <button class="icon-btn" onclick="toggleView()" title="Toggle View">⊞</button>
                    <input type="range" class="size-slider" min="100" max="300" value="180" oninput="changeThumbSize(this.value)">
                </div>
                <div class="breadcrumb" id="uploadBreadcrumb"></div>
                <div class="file-grid" id="uploadGrid"></div>
            </div>
        </div>

        <!-- FAVORITES TAB -->
        <div id="favoritesTab" class="layout" style="display:none;">
            <div class="main" style="width:100%;">
                <div class="controls-bar">
                    <input type="text" class="search-input" id="favSearchInput" placeholder="Search favorites..." oninput="filterFavorites()">
                </div>
                <div class="file-grid" id="favoritesGrid"></div>
            </div>
        </div>

        <!-- HISTORY TAB -->
        <div id="historyTab" class="layout" style="display:none;">
            <div class="main" style="width:100%;">
                <div class="controls-bar">
                    <span style="flex:1;color:var(--text-secondary);">Recently viewed files</span>
                    <button class="icon-btn" onclick="clearHistory()">Clear</button>
                </div>
                <div class="file-grid" id="historyGrid"></div>
            </div>
        </div>
    </div>

    <!-- Selection Bar -->
    <div class="selection-bar" id="selectionBar">
        <span class="selection-count"><span id="selectedCount">0</span> selected</span>
        <button class="icon-btn" onclick="downloadSelected()">⬇️ Download ZIP</button>
        <button class="icon-btn" onclick="cancelSelection()">✖️ Cancel</button>
    </div>

    <!-- Viewer -->
    <div class="viewer" id="viewer" onclick="closeViewer(event)">
        <span class="viewer-close" onclick="closeViewer()">&times;</span>
        <div class="viewer-controls">
            <button class="viewer-btn" onclick="toggleFavorite(event)" id="favBtn">☆</button>
            <a class="viewer-btn" id="downloadLink" download onclick="event.stopPropagation()">⬇</a>
            <button class="viewer-btn" onclick="rotateImage(-90, event)">↺</button>
            <button class="viewer-btn" onclick="rotateImage(90, event)">↻</button>
            <button class="viewer-btn" onclick="toggleSlideshow(event)" id="slideshowBtn">▶</button>
            <select class="viewer-btn" id="slideshowInterval" onclick="event.stopPropagation()" onchange="updateSlideshowInterval()">
                <option value="3000">3s</option>
                <option value="5000" selected>5s</option>
                <option value="10000">10s</option>
            </select>
            <button class="viewer-btn" onclick="togglePIP(event)">PIP</button>
        </div>
        <div class="slideshow-indicator" id="slideshowIndicator">Slideshow</div>
        <span class="nav-arrow prev" onclick="navigateMedia(-1, event)">❮</span>
        <div class="viewer-content" id="viewerContent"></div>
        <span class="nav-arrow next" onclick="navigateMedia(1, event)">❯</span>
        <div class="video-controls" id="videoControls" style="display:none;">
            <select class="speed-select" id="speedSelect" onchange="changeSpeed()" onclick="event.stopPropagation()">
                <option value="0.25">0.25x</option>
                <option value="0.5">0.5x</option>
                <option value="1" selected>1x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2x</option>
            </select>
            <button class="ab-btn unset" id="btnA" onclick="setMarkerA(event)">A</button>
            <button class="ab-btn unset" id="btnB" onclick="setMarkerB(event)">B</button>
            <button class="ab-btn unset" id="btnLoop" onclick="toggleABLoop(event)">Loop</button>
        </div>
        <button class="comment-toggle" onclick="toggleComments(event)">💬</button>
        <div class="comment-panel" id="commentPanel">
            <div class="comment-header"><h3>Comments</h3></div>
            <div class="comment-list" id="commentList"></div>
            <div class="comment-form">
                <input type="text" id="commentName" placeholder="Name" maxlength="50">
                <textarea id="commentText" placeholder="Write a comment..." maxlength="500"></textarea>
                <button onclick="submitComment()">Add Comment</button>
            </div>
        </div>
    </div>

    <!-- QR Modal -->
    <div class="modal" id="qrModal" onclick="closeModal('qrModal', event)">
        <div class="modal-content" onclick="event.stopPropagation()">
            <h3>Scan to Access</h3>
            <p style="margin-bottom:16px;color:var(--text-secondary);font-size:13px;">Enter your tunnel URL:</p>
            <input type="text" id="qrUrlInput" placeholder="https://xxx.trycloudflare.com" onchange="generateQR()">
            <div id="qrCodeContainer" style="text-align:center;"></div>
            <div class="modal-buttons" style="margin-top:16px;">
                <button class="modal-btn secondary" onclick="closeModal('qrModal')">Close</button>
            </div>
        </div>
    </div>

    <!-- Folder Create Modal -->
    <div class="modal" id="folderModal" onclick="closeModal('folderModal', event)">
        <div class="modal-content" onclick="event.stopPropagation()">
            <h3>Create Folder</h3>
            <input type="text" id="newFolderName" placeholder="Folder name">
            <div class="modal-buttons">
                <button class="modal-btn secondary" onclick="closeModal('folderModal')">Cancel</button>
                <button class="modal-btn primary" onclick="createFolder()">Create</button>
            </div>
        </div>
    </div>

    <script>
        // State
        let currentFolder = null, currentPath = '', mediaItems = [], allItems = [], currentMediaIndex = 0;
        let allFolders = [], isAdmin = false, currentFileId = null, commentsPanelOpen = true;
        let currentUploadDate = null, uploadMediaItems = [], allUploadItems = [];
        let favorites = [], history = JSON.parse(localStorage.getItem('viewHistory') || '[]');
        let selectMode = false, selectedFiles = [];
        let isListView = localStorage.getItem('listView') === 'true';
        let isDarkTheme = localStorage.getItem('theme') !== 'light';
        let thumbSize = parseInt(localStorage.getItem('thumbSize') || '180');
        let slideshowActive = false, slideshowTimer = null, slideshowInterval = 5000;
        let imageRotation = 0, imageZoom = 1;
        let markerA = null, markerB = null, abLoopActive = false;
        let currentViewSource = 'browse'; // 'browse' | 'upload' | 'favorites' | 'history'

        // Init
        document.addEventListener('DOMContentLoaded', () => {
            if (!isDarkTheme) document.body.classList.add('light-theme');
            document.documentElement.style.setProperty('--thumb-size', thumbSize + 'px');
            document.getElementById('sizeSlider').value = thumbSize;
            checkAdmin();
            loadFolders();
            loadFavoritesData();
            loadDiskUsage();
        });

        // Theme
        function toggleTheme() {
            isDarkTheme = !isDarkTheme;
            document.body.classList.toggle('light-theme', !isDarkTheme);
            localStorage.setItem('theme', isDarkTheme ? 'dark' : 'light');
        }

        // View toggle
        function toggleView() {
            isListView = !isListView;
            localStorage.setItem('listView', isListView);
            document.querySelectorAll('.file-grid').forEach(g => g.classList.toggle('list-view', isListView));
            renderCurrentView();
        }

        // Thumb size
        function changeThumbSize(size) {
            thumbSize = parseInt(size);
            localStorage.setItem('thumbSize', thumbSize);
            document.documentElement.style.setProperty('--thumb-size', thumbSize + 'px');
        }

        // Admin check
        async function checkAdmin() {
            try {
                const res = await fetch('/api/admin');
                const data = await res.json();
                isAdmin = data.isAdmin;
                document.getElementById('adminPanel').style.display = isAdmin ? 'block' : 'none';
            } catch { isAdmin = false; }
        }

        // Folders
        async function loadFolders() {
            const res = await fetch('/api/folders');
            allFolders = await res.json();
            const dd = document.getElementById('folderDropdown');
            dd.innerHTML = '<option value="">-- Select a folder --</option>' + allFolders.map(f =>
                '<option value="' + f.id + '"' + (currentFolder?.id === f.id ? ' selected' : '') + '>' + (f.name || f.path) + '</option>'
            ).join('');
            const mini = document.getElementById('folderListMini');
            mini.innerHTML = allFolders.map(f =>
                '<div class="folder-mini-item"><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + f.path + '">' + f.path + '</span><span class="delete" onclick="deleteFolder(\\'' + f.id + '\\')">&times;</span></div>'
            ).join('') || '<div style="color:var(--text-secondary);font-size:12px;">No folders</div>';
        }

        function onFolderSelect() {
            const id = document.getElementById('folderDropdown').value;
            if (id) selectFolder(id);
        }

        async function addFolder() {
            const input = document.getElementById('newFolderPath');
            const fp = input.value.trim();
            if (!fp) return;
            await fetch('/api/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: fp }) });
            input.value = '';
            loadFolders();
        }

        async function deleteFolder(id) {
            await fetch('/api/folders/' + id, { method: 'DELETE' });
            if (currentFolder?.id === id) { currentFolder = null; document.getElementById('fileGrid').innerHTML = ''; }
            loadFolders();
        }

        async function selectFolder(id) {
            currentFolder = allFolders.find(f => f.id === id);
            currentPath = '';
            loadFolders();
            browse();
        }

        // Browse
        async function browse(subPath = '') {
            if (!currentFolder) return;
            currentPath = subPath;
            const res = await fetch('/api/browse/' + currentFolder.id + '?path=' + encodeURIComponent(subPath));
            const data = await res.json();
            allItems = data.items;
            mediaItems = data.items.filter(i => i.mediaType);
            renderBreadcrumb(subPath);
            renderFiles();
        }

        function renderBreadcrumb(subPath) {
            const bc = document.getElementById('breadcrumb');
            let parts = [{ name: currentFolder.name, path: '' }];
            if (subPath) {
                subPath.split(/[\\\\/]/).reduce((acc, seg) => {
                    const p = acc ? acc + '/' + seg : seg;
                    parts.push({ name: seg, path: p });
                    return p;
                }, '');
            }
            bc.innerHTML = parts.map((p, i) => i < parts.length - 1
                ? '<a href="#" onclick="browse(\\'' + p.path + '\\'); return false;">' + p.name + '</a><span>/</span>'
                : '<span style="color:var(--text-primary)">' + p.name + '</span>'
            ).join('');
        }

        function renderFiles() {
            const grid = document.getElementById('fileGrid');
            grid.classList.toggle('list-view', isListView);
            grid.classList.toggle('select-mode', selectMode);
            let items = filterAndSort(allItems, document.getElementById('searchInput').value, document.getElementById('sortSelect').value);
            grid.innerHTML = items.map((item, idx) => renderFileItem(item, idx, 'browse')).join('');
        }

        function renderFileItem(item, idx, source) {
            const isSelected = selectedFiles.some(f => f.name === item.name && f.source === source);
            const isFav = favorites.some(f => f.name === item.name);
            if (item.isDir) {
                const newPath = currentPath ? currentPath + '/' + item.name : item.name;
                return isListView
                    ? '<div class="file-item" onclick="browse(\\'' + newPath + '\\')"><div class="file-thumb"><span class="icon">📁</span></div><div class="file-name">' + escapeHtml(item.name) + '</div><div class="file-meta"><span>Folder</span></div></div>'
                    : '<div class="file-item" onclick="browse(\\'' + newPath + '\\')"><div class="file-thumb"><span class="icon">📁</span></div><div class="file-name">' + escapeHtml(item.name) + '</div></div>';
            }
            const mediaIdx = mediaItems.findIndex(m => m.name === item.name);
            const thumbUrl = getThumbUrl(item, source);
            const icon = getIcon(item.mediaType);
            const checkbox = '<input type="checkbox" class="file-checkbox" ' + (isSelected ? 'checked' : '') + ' onclick="toggleFileSelect(event, \\'' + item.name + '\\', \\'' + source + '\\')">';
            const star = '<span class="file-star ' + (isFav ? 'active' : '') + '" onclick="quickToggleFav(event, \\'' + item.name + '\\', \\'' + source + '\\')">★</span>';
            const thumb = item.mediaType === 'image' ? '<img src="' + thumbUrl + '" loading="lazy">'
                : item.mediaType === 'video' ? '<img src="' + getVideoThumbUrl(item, source) + '" loading="lazy" onerror="this.outerHTML=\\'<span class=icon>🎬</span>\\'">'
                : '<span class="icon">' + icon + '</span>';
            if (isListView) {
                return '<div class="file-item ' + (isSelected ? 'selected' : '') + '" onclick="handleFileClick(' + mediaIdx + ', \\'' + source + '\\', \\'' + escapeHtml(item.name).replace(/'/g, "\\\\'") + '\\')">' + checkbox + '<div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div><div class="file-meta"><span>' + formatSize(item.size) + '</span><span>' + (item.mediaType || 'file') + '</span></div>' + star + '</div>';
            }
            return '<div class="file-item ' + (isSelected ? 'selected' : '') + '" onclick="handleFileClick(' + mediaIdx + ', \\'' + source + '\\', \\'' + escapeHtml(item.name).replace(/'/g, "\\\\'") + '\\')">' + checkbox + '<div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div>' + star + '</div>';
        }

        function getThumbUrl(item, source) {
            if (source === 'upload') return '/uploads/' + currentUploadDate + '/' + item.name;
            return '/stream/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + item.name;
        }

        function getVideoThumbUrl(item, source) {
            if (source === 'upload') return '/api/video-thumbnail-upload/' + currentUploadDate + '/' + item.name;
            return '/api/video-thumbnail/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + item.name;
        }

        function getIcon(type) {
            return { image: '🖼️', video: '🎬', audio: '🎵', text: '📝' }[type] || '📄';
        }

        function filterAndSort(items, search, sort) {
            let result = items.filter(i => !search || i.name.toLowerCase().includes(search.toLowerCase()));
            const [key, dir] = sort.split('-');
            result.sort((a, b) => {
                if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
                if (key === 'name') return dir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
                if (key === 'date') return dir === 'asc' ? new Date(a.mtime) - new Date(b.mtime) : new Date(b.mtime) - new Date(a.mtime);
                if (key === 'size') return dir === 'asc' ? a.size - b.size : b.size - a.size;
                if (key === 'type') return (a.mediaType || '').localeCompare(b.mediaType || '');
                return 0;
            });
            return result;
        }

        function filterFiles() { renderFiles(); }
        function sortFiles() { renderFiles(); }
        function refreshBrowse() { if (currentFolder) browse(currentPath); }

        // Open media
        function openMediaBySource(index, source) {
            if (selectMode) return;
            if (index < 0) return;
            currentViewSource = source;
            if (source === 'browse') openMedia(index);
            else if (source === 'upload') openUploadMedia(index);
            else if (source === 'favorites') openFavoriteMedia(index);
            else if (source === 'history') openHistoryMedia(index);
        }

        async function openMedia(index) {
            if (index < 0 || index >= mediaItems.length) return;
            currentMediaIndex = index;
            const item = mediaItems[index];
            const url = '/stream/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + item.name;
            currentFileId = 'browse:' + currentFolder.id + ':' + (currentPath ? currentPath + '/' : '') + item.name;
            const downloadUrl = '/download/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + item.name;
            await showInViewer(item, url, downloadUrl);
            addToHistory({ name: item.name, url, mediaType: item.mediaType, source: 'browse', folderId: currentFolder.id, path: currentPath });
        }

        async function showInViewer(item, url, downloadUrl) {
            const viewer = document.getElementById('viewer');
            const content = document.getElementById('viewerContent');
            const videoControls = document.getElementById('videoControls');
            imageRotation = 0; imageZoom = 1;
            videoControls.style.display = 'none';
            markerA = null; markerB = null; abLoopActive = false;
            updateABButtons();

            if (item.mediaType === 'image') {
                content.innerHTML = '<img src="' + url + '" id="viewerImage" onwheel="zoomImage(event)">';
            } else if (item.mediaType === 'video') {
                content.innerHTML = '<video src="' + url + '" id="viewerVideo" controls autoplay></video>';
                videoControls.style.display = 'flex';
                setupVideoEvents();
            } else if (item.mediaType === 'audio') {
                content.innerHTML = '<audio src="' + url + '" id="viewerAudio" controls autoplay></audio>';
            } else if (item.mediaType === 'text') {
                content.innerHTML = '<div class="text-viewer"><pre>Loading...</pre></div>';
                try {
                    const res = await fetch(url);
                    const text = await res.text();
                    content.innerHTML = '<div class="text-viewer"><pre>' + escapeHtml(text) + '</pre></div>';
                } catch { content.innerHTML = '<div class="text-viewer"><pre>Error loading</pre></div>'; }
            }

            document.getElementById('downloadLink').href = downloadUrl;
            updateFavButton();
            viewer.classList.add('active');
            loadComments();
        }

        function setupVideoEvents() {
            const video = document.getElementById('viewerVideo');
            if (!video) return;
            video.addEventListener('timeupdate', () => {
                if (abLoopActive && markerA !== null && markerB !== null) {
                    if (video.currentTime >= markerB) video.currentTime = markerA;
                }
            });
        }

        // Image controls
        function zoomImage(e) {
            e.preventDefault();
            e.stopPropagation();
            const img = document.getElementById('viewerImage');
            if (!img) return;
            imageZoom += e.deltaY > 0 ? -0.2 : 0.2;
            imageZoom = Math.max(0.5, Math.min(4, imageZoom));
            img.style.transform = 'rotate(' + imageRotation + 'deg) scale(' + imageZoom + ')';
        }

        function rotateImage(deg, e) {
            e.stopPropagation();
            const img = document.getElementById('viewerImage');
            if (!img) return;
            imageRotation = (imageRotation + deg) % 360;
            img.style.transform = 'rotate(' + imageRotation + 'deg) scale(' + imageZoom + ')';
        }

        // Video controls
        function changeSpeed() {
            const video = document.getElementById('viewerVideo');
            if (video) video.playbackRate = parseFloat(document.getElementById('speedSelect').value);
        }

        function setMarkerA(e) {
            e.stopPropagation();
            const video = document.getElementById('viewerVideo');
            if (video) { markerA = video.currentTime; updateABButtons(); }
        }

        function setMarkerB(e) {
            e.stopPropagation();
            const video = document.getElementById('viewerVideo');
            if (video) { markerB = video.currentTime; updateABButtons(); }
        }

        function toggleABLoop(e) {
            e.stopPropagation();
            if (markerA !== null && markerB !== null && markerA < markerB) {
                abLoopActive = !abLoopActive;
                const video = document.getElementById('viewerVideo');
                if (abLoopActive && video) video.currentTime = markerA;
            }
            updateABButtons();
        }

        function updateABButtons() {
            document.getElementById('btnA').className = 'ab-btn ' + (markerA !== null ? 'set' : 'unset');
            document.getElementById('btnB').className = 'ab-btn ' + (markerB !== null ? 'set' : 'unset');
            document.getElementById('btnLoop').className = 'ab-btn ' + (abLoopActive ? 'set' : 'unset');
        }

        // PIP
        async function togglePIP(e) {
            e.stopPropagation();
            const video = document.getElementById('viewerVideo');
            if (!video) return;
            try {
                if (document.pictureInPictureElement) await document.exitPictureInPicture();
                else await video.requestPictureInPicture();
            } catch {}
        }

        // Slideshow
        function toggleSlideshow(e) {
            e.stopPropagation();
            slideshowActive = !slideshowActive;
            document.getElementById('slideshowBtn').classList.toggle('active', slideshowActive);
            document.getElementById('slideshowIndicator').classList.toggle('active', slideshowActive);
            if (slideshowActive) startSlideshow();
            else stopSlideshow();
        }

        function startSlideshow() {
            stopSlideshow();
            slideshowTimer = setInterval(() => {
                const items = currentViewSource === 'upload' ? uploadMediaItems : mediaItems;
                const nextIdx = (currentMediaIndex + 1) % items.length;
                if (currentViewSource === 'upload') openUploadMedia(nextIdx);
                else openMedia(nextIdx);
            }, slideshowInterval);
        }

        function stopSlideshow() {
            if (slideshowTimer) { clearInterval(slideshowTimer); slideshowTimer = null; }
        }

        function updateSlideshowInterval() {
            slideshowInterval = parseInt(document.getElementById('slideshowInterval').value);
            if (slideshowActive) startSlideshow();
        }

        // Navigation
        function closeViewer(e) {
            if (e && e.target !== document.getElementById('viewer') && !e.target.classList.contains('viewer-close')) return;
            document.getElementById('viewer').classList.remove('active');
            document.getElementById('viewerContent').innerHTML = '';
            stopSlideshow();
            slideshowActive = false;
            document.getElementById('slideshowBtn').classList.remove('active');
            document.getElementById('slideshowIndicator').classList.remove('active');
        }

        function navigateMedia(dir, e) {
            e.stopPropagation();
            const items = currentViewSource === 'upload' ? uploadMediaItems : currentViewSource === 'favorites' ? favorites : currentViewSource === 'history' ? history.filter(h => h.mediaType) : mediaItems;
            const newIdx = currentMediaIndex + dir;
            if (newIdx >= 0 && newIdx < items.length) {
                if (currentViewSource === 'upload') openUploadMedia(newIdx);
                else if (currentViewSource === 'favorites') openFavoriteMedia(newIdx);
                else if (currentViewSource === 'history') openHistoryMedia(newIdx);
                else openMedia(newIdx);
            }
        }

        document.addEventListener('keydown', e => {
            if (!document.getElementById('viewer').classList.contains('active')) return;
            if (e.key === 'Escape') closeViewer();
            if (e.key === 'ArrowLeft') navigateMedia(-1, e);
            if (e.key === 'ArrowRight') navigateMedia(1, e);
        });

        // Tabs
        function switchTab(tab) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelector('.tab[onclick*="' + tab + '"]').classList.add('active');
            ['browseTab', 'uploadsTab', 'favoritesTab', 'historyTab'].forEach(id => document.getElementById(id).style.display = 'none');
            document.getElementById(tab + 'Tab').style.display = 'flex';
            if (tab === 'uploads') { loadUploadDates(); loadDiskUsage(); }
            if (tab === 'favorites') renderFavorites();
            if (tab === 'history') renderHistory();
        }

        // Uploads
        async function loadUploadDates() {
            const res = await fetch('/api/uploads');
            const data = await res.json();
            const container = document.getElementById('uploadDates');
            if (!data.folders.length) { container.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;">No uploads yet</div>'; return; }
            container.innerHTML = data.folders.map(date =>
                '<div class="date-item ' + (currentUploadDate === date ? 'active' : '') + '" onclick="selectUploadDate(\\'' + date + '\\')"><span class="icon">📅</span><span>' + date + '</span></div>'
            ).join('');
            if (!currentUploadDate && data.folders.length) selectUploadDate(data.folders[0]);
        }

        async function selectUploadDate(date) {
            currentUploadDate = date;
            loadUploadDates();
            const res = await fetch('/api/uploads/' + date);
            const data = await res.json();
            allUploadItems = data.items;
            uploadMediaItems = data.items.filter(i => i.mediaType);
            document.getElementById('uploadBreadcrumb').innerHTML = '<span style="color:var(--text-primary)">Uploads</span><span>/</span><span style="color:var(--text-primary)">' + date + '</span>';
            renderUploadFiles();
        }

        function renderUploadFiles() {
            const grid = document.getElementById('uploadGrid');
            grid.classList.toggle('list-view', isListView);
            grid.classList.toggle('select-mode', selectMode);
            let items = filterAndSort(allUploadItems, document.getElementById('uploadSearchInput').value, document.getElementById('uploadSortSelect').value);
            grid.innerHTML = items.map((item, idx) => {
                const mediaIdx = uploadMediaItems.findIndex(m => m.name === item.name);
                return renderUploadItem(item, mediaIdx);
            }).join('');
        }

        function renderUploadItem(item, mediaIdx) {
            const isSelected = selectedFiles.some(f => f.name === item.name && f.source === 'upload');
            const isFav = favorites.some(f => f.name === item.name);
            const url = '/uploads/' + currentUploadDate + '/' + item.name;
            const thumbUrl = item.mediaType === 'video' ? '/api/video-thumbnail-upload/' + currentUploadDate + '/' + item.name : url;
            const icon = getIcon(item.mediaType);
            const checkbox = '<input type="checkbox" class="file-checkbox" ' + (isSelected ? 'checked' : '') + ' onclick="toggleFileSelect(event, \\'' + item.name + '\\', \\'upload\\')">';
            const star = '<span class="file-star ' + (isFav ? 'active' : '') + '" onclick="quickToggleFav(event, \\'' + item.name + '\\', \\'upload\\')">★</span>';
            const thumb = item.mediaType === 'image' ? '<img src="' + url + '" loading="lazy">'
                : item.mediaType === 'video' ? '<img src="' + thumbUrl + '" loading="lazy" onerror="this.outerHTML=\\'<span class=icon>🎬</span>\\'">'
                : '<span class="icon">' + icon + '</span>';
            if (isListView) {
                return '<div class="file-item ' + (isSelected ? 'selected' : '') + '" onclick="handleFileClick(' + mediaIdx + ', \\'upload\\', \\'' + escapeHtml(item.name).replace(/'/g, "\\\\'") + '\\')">' + checkbox + '<div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div><div class="file-meta"><span>' + formatSize(item.size) + '</span></div>' + star + '</div>';
            }
            return '<div class="file-item ' + (isSelected ? 'selected' : '') + '" onclick="handleFileClick(' + mediaIdx + ', \\'upload\\', \\'' + escapeHtml(item.name).replace(/'/g, "\\\\'") + '\\')">' + checkbox + '<div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div>' + star + '</div>';
        }

        function filterUploadFiles() { renderUploadFiles(); }
        function sortUploadFiles() { renderUploadFiles(); }
        function refreshUploads() { if (currentUploadDate) selectUploadDate(currentUploadDate); else loadUploadDates(); }

        async function openUploadMedia(index) {
            if (index < 0 || index >= uploadMediaItems.length) return;
            currentMediaIndex = index;
            const item = uploadMediaItems[index];
            const url = '/uploads/' + currentUploadDate + '/' + item.name;
            currentFileId = 'upload:' + currentUploadDate + ':' + item.name;
            const downloadUrl = '/download-upload/' + currentUploadDate + '/' + item.name;
            currentViewSource = 'upload';
            await showInViewer(item, url, downloadUrl);
            addToHistory({ name: item.name, url, mediaType: item.mediaType, source: 'upload', date: currentUploadDate });
        }

        // Upload files
        document.getElementById('fileInput').addEventListener('change', e => uploadFiles(e.target.files));
        const uploadZone = document.getElementById('uploadZone');
        uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('dragover'); });
        uploadZone.addEventListener('dragleave', e => { e.preventDefault(); uploadZone.classList.remove('dragover'); });
        uploadZone.addEventListener('drop', e => { e.preventDefault(); uploadZone.classList.remove('dragover'); uploadFiles(e.dataTransfer.files); });

        async function uploadFiles(files) {
            if (!files.length) return;
            const formData = new FormData();
            for (let f of files) formData.append('files', f);
            const progressDiv = document.getElementById('uploadProgress');
            const progressFill = document.getElementById('progressFill');
            const statusDiv = document.getElementById('uploadStatus');
            progressDiv.style.display = 'block';
            progressFill.style.width = '0%';
            statusDiv.textContent = 'Uploading ' + files.length + ' file(s)...';
            const xhr = new XMLHttpRequest();
            xhr.upload.addEventListener('progress', e => {
                if (e.lengthComputable) {
                    const pct = Math.round((e.loaded / e.total) * 100);
                    progressFill.style.width = pct + '%';
                    statusDiv.textContent = 'Uploading... ' + pct + '%';
                }
            });
            xhr.onload = () => {
                if (xhr.status === 200) {
                    statusDiv.textContent = 'Upload complete!';
                    setTimeout(() => { progressDiv.style.display = 'none'; loadUploadDates(); loadDiskUsage(); }, 2000);
                } else statusDiv.textContent = 'Upload failed!';
            };
            xhr.onerror = () => statusDiv.textContent = 'Upload failed!';
            xhr.open('POST', '/api/upload');
            xhr.send(formData);
            document.getElementById('fileInput').value = '';
        }

        // Disk usage
        async function loadDiskUsage() {
            try {
                const res = await fetch('/api/disk-usage');
                const data = await res.json();
                document.getElementById('diskUsage').innerHTML = '<div class="disk-text">Used: ' + data.usedFormatted + '</div>';
            } catch {}
        }

        // Favorites
        async function loadFavoritesData() {
            try {
                const res = await fetch('/api/favorites');
                const data = await res.json();
                favorites = data.items || [];
            } catch { favorites = []; }
        }

        function renderFavorites() {
            const grid = document.getElementById('favoritesGrid');
            grid.classList.toggle('list-view', isListView);
            const search = document.getElementById('favSearchInput').value.toLowerCase();
            const filtered = favorites.filter(f => !search || f.name.toLowerCase().includes(search));
            grid.innerHTML = filtered.length ? filtered.map((item, idx) => {
                const icon = getIcon(item.mediaType);
                const thumb = item.mediaType === 'image' ? '<img src="' + item.url + '" loading="lazy">' : '<span class="icon">' + icon + '</span>';
                return '<div class="file-item" onclick="openFavoriteMedia(' + idx + ')"><div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div><span class="file-star active" onclick="removeFavorite(event, \\'' + item.fileId + '\\')">★</span></div>';
            }).join('') : '<div style="color:var(--text-secondary);padding:40px;text-align:center;">No favorites yet</div>';
        }

        function filterFavorites() { renderFavorites(); }

        async function openFavoriteMedia(index) {
            if (index < 0 || index >= favorites.length) return;
            currentMediaIndex = index;
            const item = favorites[index];
            currentFileId = item.fileId;
            currentViewSource = 'favorites';
            await showInViewer(item, item.url, item.url.replace('/stream/', '/download/').replace('/uploads/', '/download-upload/'));
        }

        async function toggleFavorite(e) {
            e.stopPropagation();
            const items = currentViewSource === 'upload' ? uploadMediaItems : mediaItems;
            const item = items[currentMediaIndex];
            if (!item) return;
            const isFav = favorites.some(f => f.fileId === currentFileId);
            if (isFav) {
                await fetch('/api/favorites/' + encodeURIComponent(currentFileId), { method: 'DELETE' });
                favorites = favorites.filter(f => f.fileId !== currentFileId);
            } else {
                const url = currentViewSource === 'upload' ? '/uploads/' + currentUploadDate + '/' + item.name : '/stream/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + item.name;
                await fetch('/api/favorites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: currentFileId, name: item.name, url, mediaType: item.mediaType }) });
                favorites.push({ fileId: currentFileId, name: item.name, url, mediaType: item.mediaType });
            }
            updateFavButton();
        }

        function updateFavButton() {
            const isFav = favorites.some(f => f.fileId === currentFileId);
            document.getElementById('favBtn').textContent = isFav ? '★' : '☆';
            document.getElementById('favBtn').classList.toggle('active', isFav);
        }

        function quickToggleFav(e, name, source) {
            e.stopPropagation();
            // Quick toggle from grid - simplified
            const items = source === 'upload' ? uploadMediaItems : mediaItems;
            const item = items.find(i => i.name === name);
            if (!item) return;
            const fileId = source === 'upload' ? 'upload:' + currentUploadDate + ':' + name : 'browse:' + currentFolder.id + ':' + (currentPath ? currentPath + '/' : '') + name;
            const url = source === 'upload' ? '/uploads/' + currentUploadDate + '/' + name : '/stream/' + currentFolder.id + '/' + (currentPath ? currentPath + '/' : '') + name;
            const isFav = favorites.some(f => f.fileId === fileId);
            if (isFav) {
                fetch('/api/favorites/' + encodeURIComponent(fileId), { method: 'DELETE' });
                favorites = favorites.filter(f => f.fileId !== fileId);
            } else {
                fetch('/api/favorites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId, name, url, mediaType: item.mediaType }) });
                favorites.push({ fileId, name, url, mediaType: item.mediaType });
            }
            renderCurrentView();
        }

        async function removeFavorite(e, fileId) {
            e.stopPropagation();
            await fetch('/api/favorites/' + encodeURIComponent(fileId), { method: 'DELETE' });
            favorites = favorites.filter(f => f.fileId !== fileId);
            renderFavorites();
        }

        // History
        function addToHistory(item) {
            history = history.filter(h => h.url !== item.url);
            history.unshift(item);
            if (history.length > 50) history.pop();
            localStorage.setItem('viewHistory', JSON.stringify(history));
        }

        function renderHistory() {
            const grid = document.getElementById('historyGrid');
            grid.classList.toggle('list-view', isListView);
            grid.innerHTML = history.length ? history.map((item, idx) => {
                const icon = getIcon(item.mediaType);
                const thumb = item.mediaType === 'image' ? '<img src="' + item.url + '" loading="lazy">' : '<span class="icon">' + icon + '</span>';
                return '<div class="file-item" onclick="openHistoryMedia(' + idx + ')"><div class="file-thumb">' + thumb + '</div><div class="file-name">' + escapeHtml(item.name) + '</div></div>';
            }).join('') : '<div style="color:var(--text-secondary);padding:40px;text-align:center;">No history</div>';
        }

        async function openHistoryMedia(index) {
            const item = history[index];
            if (!item) return;
            currentMediaIndex = index;
            currentFileId = item.source === 'upload' ? 'upload:' + item.date + ':' + item.name : 'browse:' + item.folderId + ':' + (item.path ? item.path + '/' : '') + item.name;
            currentViewSource = 'history';
            const downloadUrl = item.url.replace('/stream/', '/download/').replace('/uploads/', '/download-upload/');
            await showInViewer(item, item.url, downloadUrl);
        }

        function clearHistory() {
            history = [];
            localStorage.removeItem('viewHistory');
            renderHistory();
        }

        // Selection mode
        function toggleSelectMode() {
            selectMode = !selectMode;
            selectedFiles = [];
            document.getElementById('selectionBar').classList.toggle('active', selectMode);
            renderCurrentView();
        }

        function handleFileClick(mediaIdx, source, name) {
            if (selectMode) {
                toggleFileSelectByName(name, source);
            } else {
                openMediaBySource(mediaIdx, source);
            }
        }

        function toggleFileSelectByName(name, source) {
            const idx = selectedFiles.findIndex(f => f.name === name && f.source === source);
            if (idx >= 0) selectedFiles.splice(idx, 1);
            else {
                const items = source === 'upload' ? allUploadItems : allItems;
                const item = items.find(i => i.name === name);
                if (item) selectedFiles.push({ ...item, source, path: source === 'upload' ? currentUploadDate + '/' + name : (currentPath ? currentPath + '/' : '') + name, folderId: currentFolder?.id });
            }
            document.getElementById('selectedCount').textContent = selectedFiles.length;
            renderCurrentView();
        }

        function toggleFileSelect(e, name, source) {
            e.stopPropagation();
            const idx = selectedFiles.findIndex(f => f.name === name && f.source === source);
            if (idx >= 0) selectedFiles.splice(idx, 1);
            else {
                const items = source === 'upload' ? allUploadItems : allItems;
                const item = items.find(i => i.name === name);
                if (item) selectedFiles.push({ ...item, source, path: source === 'upload' ? currentUploadDate + '/' + name : (currentPath ? currentPath + '/' : '') + name, folderId: currentFolder?.id });
            }
            document.getElementById('selectedCount').textContent = selectedFiles.length;
            renderCurrentView();
        }

        function cancelSelection() {
            selectMode = false;
            selectedFiles = [];
            document.getElementById('selectionBar').classList.remove('active');
            renderCurrentView();
        }

        async function downloadSelected() {
            if (!selectedFiles.length) return;
            const source = selectedFiles[0].source;
            const files = selectedFiles.map(f => ({ path: f.path, name: f.name, folderId: f.folderId }));
            const res = await fetch('/api/download-zip', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ files, source })
            });
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'download.zip';
            a.click();
            URL.revokeObjectURL(url);
            cancelSelection();
        }

        function renderCurrentView() {
            const tab = document.querySelector('.tab.active').textContent.toLowerCase();
            if (tab === 'browse') renderFiles();
            else if (tab === 'uploads') renderUploadFiles();
            else if (tab === 'favorites') renderFavorites();
            else if (tab === 'history') renderHistory();
        }

        // Comments
        function toggleComments(e) {
            e.stopPropagation();
            commentsPanelOpen = !commentsPanelOpen;
            document.getElementById('commentPanel').style.display = commentsPanelOpen ? 'flex' : 'none';
            document.querySelector('.comment-toggle').style.right = commentsPanelOpen ? '340px' : '20px';
            document.querySelector('.nav-arrow.next').style.right = commentsPanelOpen ? '340px' : '10px';
        }

        async function loadComments() {
            if (!currentFileId) return;
            const list = document.getElementById('commentList');
            list.innerHTML = '<div class="no-comments">Loading...</div>';
            try {
                const res = await fetch('/api/comments/' + encodeURIComponent(currentFileId));
                const data = await res.json();
                if (!data.comments.length) { list.innerHTML = '<div class="no-comments">No comments yet</div>'; return; }
                list.innerHTML = data.comments.map(c => {
                    const deleteBtn = isAdmin ? '<button class="comment-delete" onclick="deleteComment(\\'' + c.id + '\\', event)">&times;</button>' : '';
                    return '<div class="comment-item"><div class="comment-item-header"><span class="comment-name">' + escapeHtml(c.name) + '</span><span class="comment-time">' + new Date(c.time).toLocaleString() + '</span>' + deleteBtn + '</div><div class="comment-text">' + escapeHtml(c.text) + '</div></div>';
                }).join('');
            } catch { list.innerHTML = '<div class="no-comments">Error loading</div>'; }
        }

        async function submitComment() {
            const name = document.getElementById('commentName').value.trim();
            const text = document.getElementById('commentText').value.trim();
            if (!name || !text) { alert('Please enter name and comment'); return; }
            try {
                const res = await fetch('/api/comments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: currentFileId, name, text }) });
                if (res.ok) { document.getElementById('commentText').value = ''; loadComments(); }
            } catch { alert('Error'); }
        }

        async function deleteComment(commentId, e) {
            e.stopPropagation();
            if (!confirm('Delete?')) return;
            await fetch('/api/comments/' + encodeURIComponent(currentFileId) + '/' + commentId, { method: 'DELETE' });
            loadComments();
        }

        // QR Code
        function showQRModal() {
            document.getElementById('qrModal').classList.add('active');
        }

        async function generateQR() {
            const url = document.getElementById('qrUrlInput').value.trim();
            if (!url) return;
            try {
                const res = await fetch('/api/qrcode?url=' + encodeURIComponent(url));
                const data = await res.json();
                document.getElementById('qrCodeContainer').innerHTML = '<img src="' + data.qrcode + '" style="margin-top:16px;">';
            } catch {}
        }

        function closeModal(id, e) {
            if (e && e.target !== document.getElementById(id)) return;
            document.getElementById(id).classList.remove('active');
        }

        // Helpers
        function escapeHtml(text) {
            return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }

        function formatSize(bytes) {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
            if (bytes < 1024*1024*1024) return (bytes/1024/1024).toFixed(1) + ' MB';
            return (bytes/1024/1024/1024).toFixed(2) + ' GB';
        }
    </script>
</body>
</html>`;
}

app.listen(PORT, () => {
    console.log('');
    console.log('  Media Streamer v2.0 started');
    console.log('  Local: http://localhost:' + PORT);
    console.log('');
    console.log('  To expose externally, run:');
    console.log('  cloudflared tunnel --url http://localhost:' + PORT);
    console.log('');
});
