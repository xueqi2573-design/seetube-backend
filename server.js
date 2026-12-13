// server.js - SeeTube Backend API (Final Streaming Version)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const app = express();
app.use(cors());
app.use(express.json());

const API_ID = parseInt(process.env.TG_API_ID);
const API_HASH = process.env.TG_API_HASH;
const STRING_SESSION = process.env.TG_STRING_SESSION;
const CHAT_ID = parseInt(process.env.TG_CHAT_ID);

const client = new TelegramClient(
    new StringSession(STRING_SESSION),
    API_ID,
    API_HASH,
    { connectionRetries: 5 }
);

let isConnected = false;
async function ensureConnected() {
    if (isConnected) return true;
    try {
        await client.connect();
        isConnected = true;
        console.log("✅ Connected to Telegram");
        return true;
    } catch (err) {
        console.error("❌ Telegram connect failed:", err.message);
        return false;
    }
}

// === DATABASE VIDEO ===
let videos = [
    {
        id: "1",
        title: "Video Pertama Saya di SeeTube",
        channel: "SeeTube Cloud",
        thumbnail: "https://picsum.photos/seed/seetube1/640/360",
        messageId: 6,        // ← NANTI GANTI dengan messageId ASLI
        duration: 600,
        views: 0
    }
];

app.get('/', (req, res) => {
    res.json({
        name: "SeeTube API",
        version: "2.0.0",
        status: "running",
        platform: "Railway",
        endpoints: ["/api/videos", "/api/stream/:id"]
    });
});

app.get('/api/videos', (req, res) => {
    const response = videos.map(v => ({
        id: v.id,
        title: v.title,
        channel: v.channel,
        thumbnail: v.thumbnail,
        duration: v.duration,
        views: v.views,
        streamUrl: `/api/stream/${v.id}`
    }));
    res.json(response);
});

app.get('/api/stream/:id', async (req, res) => {
    const video = videos.find(v => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: "Video tidak ditemukan" });

    const connected = await ensureConnected();
    if (!connected) return res.status(503).json({ error: "Telegram tidak bisa connect. Cek STRING_SESSION." });

    try {
        const messages = await client.getMessages(CHAT_ID, { ids: [video.messageId] });
        if (!messages[0]) return res.status(404).json({ error: "Pesan tidak ada di channel. Cek messageId & TG_CHAT_ID." });

        const msg = messages[0];
        const media = msg.document || msg.video;
        if (!media) return res.status(400).json({ error: "Pesan bukan file video. Upload MP4 ke channel." });

        const fileSize = Number(media.size);
        const mimeType = media.mimeType || 'video/mp4';

        // Batasi chunk maksimum per permintaan (mis. 2 MB) agar streaming responsif dan stabil
        const MAX_CHUNK = 2 * 1024 * 1024;
        let start = 0;
        let end = Math.min(fileSize - 1, MAX_CHUNK - 1);
        let statusCode = 200;

        if (req.headers.range) {
            const parts = req.headers.range.replace(/bytes=/, "").split("-");
            start = parseInt(parts[0], 10) || 0;
            if (start >= fileSize) {
                res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
                return res.end();
            }
            const requestedEnd = parts[1] ? parseInt(parts[1], 10) : Math.min(start + MAX_CHUNK - 1, fileSize - 1);
            end = Math.min(requestedEnd, start + MAX_CHUNK - 1, fileSize - 1);
            statusCode = 206;
        }

        const chunkLength = end - start + 1;

        res.status(statusCode);
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Length', chunkLength);
        if (statusCode === 206) {
            res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        }

        video.views = (video.views || 0) + 1;

        let sent = 0;
        for await (const chunk of client.iterDownload({
            file: media,
            offset: BigInt(start),
            requestSize: 512 * 1024
        })) {
            if (res.writableEnded || res.closed) break;

            const remaining = chunkLength - sent;
            if (remaining <= 0) break;

            const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
            res.write(slice);
            sent += slice.length;
        }

        res.end();
    } catch (error) {
        console.error("[SeeTube Error]", error);
        if (!res.headersSent) {
            res.status(500).json({ error: "Gagal streaming: " + error.message });
        } else {
            res.end();
        }
    }
});

app.get('/health', (req, res) => {
    res.json({ status: "OK", telegramConnected: isConnected, uptime: process.uptime() });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🎬 SeeTube API running on port ${PORT}`);
});
