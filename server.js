// server.js - SeeTube Backend API (v3.1 - Streaming Stabil, Blok Selaras & Diagnostik Lengkap)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const app = express();

// Konfigurasi CORS (izinkan GitHub Pages & akses langsung)
app.use(cors({
    origin: "*",
    methods: ["GET", "HEAD", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Range", "Authorization"]
}));
app.use(express.json());

// Validasi Environment Variables
const API_ID = parseInt(process.env.TG_API_ID, 10);
const API_HASH = (process.env.TG_API_HASH || "").trim();
const STRING_SESSION = (process.env.TG_STRING_SESSION || "").trim();
const RAW_CHAT_ID = (process.env.TG_CHAT_ID || "").trim();

if (!API_ID || Number.isNaN(API_ID) || !API_HASH || !STRING_SESSION || !RAW_CHAT_ID) {
    console.warn("⚠️ Peringatan: Salah satu env TG_API_ID, TG_API_HASH, TG_STRING_SESSION, atau TG_CHAT_ID belum lengkap.");
}

// Konversi CHAT_ID ke BigInt jika berupa angka (termasuk ID channel negatif -100...)
const CHAT_ID = /^-?\d+$/.test(RAW_CHAT_ID) ? BigInt(RAW_CHAT_ID) : RAW_CHAT_ID;

const client = new TelegramClient(
    new StringSession(STRING_SESSION),
    API_ID,
    API_HASH,
    {
        connectionRetries: 5,
        retryDelay: 1000,
        autoReconnect: true
    }
);

let isConnected = false;
let connectingPromise = null;

// Mencegah koneksi ganda bersamaan (race condition) & auto-reconnect jika putus
async function ensureConnected() {
    if (isConnected && client.connected) {
        return true;
    }

    if (connectingPromise) {
        return connectingPromise;
    }

    connectingPromise = (async () => {
        try {
            if (!client.connected) {
                await client.connect();
            }
            isConnected = Boolean(client.connected);
            if (isConnected) {
                console.log("✅ Connected to Telegram");
            }
            return isConnected;
        } catch (err) {
            isConnected = false;
            console.error("❌ Telegram connect failed:", err.message);
            return false;
        } finally {
            connectingPromise = null;
        }
    })();

    return connectingPromise;
}

// === DATABASE VIDEO ===
// Pastikan messageId sesuai dengan ID pesan video di channel Telegram kamu
let videos = [
    {
        id: "1",
        title: "Video Pertama Saya di SeeTube",
        channel: "SeeTube Cloud",
        thumbnail: "https://picsum.photos/seed/seetube1/640/360",
        messageId: 10,
        duration: 600,
        views: 0
    }
];

function findVideoById(id) {
    return videos.find(v => String(v.id) === String(id));
}

function extractMediaFromMessage(msg) {
    if (!msg) return null;
    if (msg.video) return msg.video;
    if (msg.document) {
        const mime = (msg.document.mimeType || "").toLowerCase();
        const attrs = msg.document.attributes || [];
        const isVideoAttr = attrs.some(a => a && a.className === "DocumentAttributeVideo");
        const hasVideoExt = attrs.some(
            a => a && typeof a.fileName === "string" && /\.(mp4|webm|ogg|mov|m4v)$/i.test(a.fileName)
        );
        if (mime.startsWith("video/") || isVideoAttr || hasVideoExt) {
            return msg.document;
        }
    }
    return null;
}

function normalizeVideoMimeType(media) {
    const rawMime = (media && media.mimeType ? media.mimeType : "").toLowerCase().trim();
    if (rawMime.startsWith("video/")) {
        return rawMime;
    }
    return "video/mp4";
}

// Root info
app.get('/', (req, res) => {
    res.json({
        name: "SeeTube API",
        version: "3.1.0",
        status: "running",
        platform: "Railway",
        endpoints: ["/api/videos", "/api/stream/:id", "/health"]
    });
});

// Daftar video
app.get('/api/videos', (req, res) => {
    const response = videos.map(v => ({
        id: String(v.id),
        title: v.title,
        channel: v.channel,
        thumbnail: v.thumbnail,
        duration: v.duration,
        views: v.views,
        streamUrl: `/api/stream/${v.id}`
    }));
    res.json(response);
});

// HEAD request untuk pemeriksaan metadata oleh browser/player
app.head('/api/stream/:id', async (req, res) => {
    const video = findVideoById(req.params.id);
    if (!video) return res.status(404).end();

    const connected = await ensureConnected();
    if (!connected) return res.status(503).end();

    try {
        const messages = await client.getMessages(CHAT_ID, { ids: [Number(video.messageId)] });
        const media = extractMediaFromMessage(messages && messages[0]);
        if (!media) return res.status(400).end();

        const fileSize = Number(media.size);
        const mimeType = normalizeVideoMimeType(media);

        res.status(200);
        res.setHeader("Content-Type", mimeType);
        res.setHeader("Content-Length", fileSize);
        res.setHeader("Accept-Ranges", "bytes");
        res.end();
    } catch (err) {
        isConnected = false;
        console.error("[SeeTube HEAD Error]", err.message);
        res.status(500).end();
    }
});

// Endpoint streaming video dengan dukungan HTTP Range & iterDownload
app.get('/api/stream/:id', async (req, res) => {
    const video = findVideoById(req.params.id);
    if (!video) {
        return res.status(404).json({ error: "Video tidak ditemukan" });
    }

    const connected = await ensureConnected();
    if (!connected) {
        return res.status(503).json({ error: "Telegram tidak bisa connect. Cek TG_STRING_SESSION & env." });
    }

    let clientAborted = false;
    req.on("aborted", () => {
        clientAborted = true;
    });
    res.on("close", () => {
        if (!res.writableFinished) {
            clientAborted = true;
        }
    });

    try {
        console.log(`[SeeTube] Streaming: ${video.title} (id: ${video.id}, msgId: ${video.messageId}, reqRange: ${req.headers.range || "none"})`);

        const messages = await client.getMessages(CHAT_ID, { ids: [Number(video.messageId)] });
        const msg = messages && messages[0];
        if (!msg) {
            return res.status(404).json({ error: "Pesan tidak ditemukan di channel. Cek messageId & TG_CHAT_ID." });
        }

        const media = extractMediaFromMessage(msg);
        if (!media) {
            return res.status(400).json({ error: "Pesan bukan file video yang didukung. Pastikan mengunggah video MP4." });
        }

        const fileSize = Number(media.size);
        if (!fileSize || Number.isNaN(fileSize) || fileSize <= 0) {
            return res.status(400).json({ error: "Ukuran file video tidak valid." });
        }

        const mimeType = normalizeVideoMimeType(media);
        console.log(`[SeeTube] Media -> mime: ${mimeType}, size: ${fileSize}, reqRange: ${req.headers.range || "none"}`);

        // Maksimal 3 MB per respons agar streaming responsif & tidak membebani memori
        const MAX_CHUNK_SIZE = 3 * 1024 * 1024;
        const BLOCK_SIZE = 131072; // 128 KB (ukuran blok standar GramJS)

        let start = 0;
        let end = Math.min(fileSize - 1, MAX_CHUNK_SIZE - 1);
        let statusCode = 200;

        if (req.headers.range) {
            const match = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range.trim());
            if (!match) {
                res.status(416);
                res.setHeader("Content-Range", `bytes */${fileSize}`);
                return res.end();
            }

            const startStr = match[1];
            const endStr = match[2];

            if (startStr === "" && endStr !== "") {
                const suffixLen = parseInt(endStr, 10);
                start = Math.max(0, fileSize - suffixLen);
                end = fileSize - 1;
            } else {
                start = startStr ? parseInt(startStr, 10) : 0;
                if (Number.isNaN(start) || start < 0 || start >= fileSize) {
                    res.status(416);
                    res.setHeader("Content-Range", `bytes */${fileSize}`);
                    return res.end();
                }

                if (endStr) {
                    const parsedEnd = parseInt(endStr, 10);
                    if (Number.isNaN(parsedEnd) || parsedEnd < start) {
                        res.status(416);
                        res.setHeader("Content-Range", `bytes */${fileSize}`);
                        return res.end();
                    }
                    end = Math.min(parsedEnd, start + MAX_CHUNK_SIZE - 1, fileSize - 1);
                } else {
                    end = Math.min(start + MAX_CHUNK_SIZE - 1, fileSize - 1);
                }
            }

            statusCode = 206;
        }

        const contentLength = end - start + 1;
        console.log(`[SeeTube] Kirim range: ${start}-${end}/${fileSize} (${contentLength} bytes, status ${statusCode})`);

        res.status(statusCode);
        res.setHeader("Content-Type", mimeType);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Content-Length", contentLength);
        if (statusCode === 206) {
            res.setHeader("Content-Range", `bytes ${start}-${end}/${fileSize}`);
        }

        // Selaraskan offset ke kelipatan BLOCK_SIZE agar awal chunk GramJS konsisten
        const alignedStart = Math.floor(start / BLOCK_SIZE) * BLOCK_SIZE;
        let skipBytes = start - alignedStart;
        let sentBytes = 0;
        let viewIncremented = false;

        const downloadIter = client.iterDownload({
            file: media,
            offset: BigInt(alignedStart),
            requestSize: 512 * 1024
        });

        for await (const chunk of downloadIter) {
            if (clientAborted || res.writableEnded || res.closed) {
                break;
            }

            const remaining = contentLength - sentBytes;
            if (remaining <= 0) {
                break;
            }

            if (!chunk || chunk.length === 0) {
                continue;
            }

            let workingChunk = chunk;

            // Buang byte di awal blok jika alignedStart lebih kecil dari start yang diminta
            if (skipBytes > 0) {
                if (workingChunk.length <= skipBytes) {
                    skipBytes -= workingChunk.length;
                    continue;
                }
                workingChunk = workingChunk.subarray(skipBytes);
                skipBytes = 0;
            }

            const slice = workingChunk.length > remaining ? workingChunk.subarray(0, remaining) : workingChunk;
            const canContinue = res.write(slice);
            sentBytes += slice.length;

            if (!viewIncremented && sentBytes > 0) {
                video.views = (video.views || 0) + 1;
                viewIncremented = true;
            }

            if (!canContinue) {
                await new Promise(resolve => res.once("drain", resolve));
            }
        }

        console.log(`[SeeTube] Selesai kirim ${sentBytes}/${contentLength} bytes (status ${statusCode}, mime: ${mimeType})`);
        if (!res.writableEnded) {
            res.end();
        }
    } catch (error) {
        isConnected = false;
        console.error("[SeeTube Stream Error]", error);
        if (!res.headersSent) {
            res.status(500).json({ error: "Gagal streaming video: " + error.message });
        } else if (!res.writableEnded) {
            res.end();
        }
    }
});

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: "OK",
        telegramConnected: Boolean(isConnected && client.connected),
        videosCount: videos.length,
        uptime: process.uptime()
    });
});

// Tangkap error tak terduga agar proses Node di Railway tidak langsung mati diam-diam
process.on("unhandledRejection", (reason) => {
    console.error("[Unhandled Rejection]", reason);
});

process.on("uncaughtException", (err) => {
    console.error("[Uncaught Exception]", err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🎬 SeeTube API v3.1 running on port ${PORT}`);
});
