// server.js - SeeTube Backend API (Streaming Stabil dengan iterDownload)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const app = express();
app.use(cors());
app.use(express.json());

const API_ID = parseInt(process.env.TG_API_ID, 10);
const API_HASH = process.env.TG_API_HASH;
const STRING_SESSION = process.env.TG_STRING_SESSION;

const rawChatId = (process.env.TG_CHAT_ID || "").trim();
const CHAT_ID = /^-?\d+$/.test(rawChatId) ? BigInt(rawChatId) : rawChatId;

const client = new TelegramClient(
    new StringSession(STRING_SESSION),
    API_ID,
    API_HASH,
    { connectionRetries: 5 }
);

let isConnected = false;

async function ensureConnected() {
    if (isConnected && client.connected) return true;
    try {
        if (!client.connected) {
            await client.connect();
        }
        isConnected = true;
        console.log("✅ Connected to Telegram");
        return true;
    } catch (err) {
        isConnected = false;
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
        messageId: 8, // Sesuaikan dengan messageId video asli di channel Telegram
        duration: 600,
        views: 0
    }
];

app.get('/', (req, res) => {
    res.json({
        name: "SeeTube API",
        version: "2.1.0",
        status: "running",
        platform: "Railway",
        endpoints: ["/api/videos", "/api/stream/:id", "/health"]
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
    if (!video) {
        return res.status(404).json({ error: "Video tidak ditemukan" });
    }

    const connected = await ensureConnected();
    if (!connected) {
        return res.status(503).json({ error: "Telegram tidak bisa connect. Cek TG_STRING_SESSION." });
    }

    try {
        console.log(`[SeeTube] Streaming: ${video.title} (msgId: ${video.messageId})`);

        const messages = await client.getMessages(CHAT_ID, { ids: [video.messageId] });
        const msg = messages && messages[0];
        if (!msg) {
            return res.status(404).json({ error: "Pesan tidak ada di channel. Cek messageId & TG_CHAT_ID." });
        }

        const media = msg.document || msg.video;
        if (!media) {
            return res.status(400).json({ error: "Pesan bukan file video. Upload video MP4 ke channel." });
        }

        const fileSize = Number(media.size);
        let mimeType = media.mimeType || 'video/mp4';
        if (!mimeType.startsWith('video/')) {
            mimeType = 'video/mp4';
        }

        console.log(`[SeeTube] Media info -> mimeType: ${mimeType}, size: ${fileSize}`);

        // Batas chunk per request (3 MB) agar respons cepat, hemat memori, dan stabil
        const MAX_CHUNK = 3 * 1024 * 1024;
        let start = 0;
        let end = Math.min(fileSize - 1, MAX_CHUNK - 1);
        let statusCode = 200;

        if (req.headers.range) {
            const match = /bytes=(\d*)-(\d*)/.exec(req.headers.range);
            if (match) {
                start = match[1] ? parseInt(match[1], 10) : 0;
                if (start >= fileSize || start < 0) {
                    res.status(416);
                    res.setHeader('Content-Range', `bytes */${fileSize}`);
                    return res.end();
                }
                const requestedEnd = match[2] ? parseInt(match[2], 10) : Math.min(start + MAX_CHUNK - 1, fileSize - 1);
                end = Math.min(requestedEnd, start + MAX_CHUNK - 1, fileSize - 1);
                statusCode = 206;
            }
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

        let sentBytes = 0;
        let viewCounted = false;

        req.on('close', () => {
            // Client/browser menutup koneksi stream lebih awal (normal saat seeking/close modal)
        });

        for await (const chunk of client.iterDownload({
            file: media,
            offset: BigInt(start),
            requestSize: 512 * 1024
        })) {
            if (res.writableEnded || res.closed) break;

            const remaining = chunkLength - sentBytes;
            if (remaining <= 0) break;

            const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
            res.write(slice);
            sentBytes += slice.length;

            if (!viewCounted && sentBytes > 0) {
                video.views = (video.views || 0) + 1;
                viewCounted = true;
            }
        }

        console.log(`[SeeTube] Terkirim ${sentBytes}/${chunkLength} bytes (status ${statusCode})`);
        res.end();
    } catch (error) {
        isConnected = false;
        console.error("[SeeTube Error]", error);
        if (!res.headersSent) {
            res.status(500).json({ error: "Gagal streaming: " + error.message });
        } else if (!res.writableEnded) {
            res.end();
        }
    }
});

app.get('/health', (req, res) => {
    res.json({
        status: "OK",
        telegramConnected: Boolean(isConnected && client.connected),
        uptime: process.uptime()
    });
});


const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🎬 SeeTube API running on port ${PORT}`);
});
