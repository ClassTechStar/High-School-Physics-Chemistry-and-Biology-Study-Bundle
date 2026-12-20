// ai-crypto.js — API Key 本地加密（WebCrypto AES-GCM，v1.12 S5，ESM 纯函数）
//
// 需求依据（优化方案 §4 原则 1 / §10）：
//   · Key 只在本机加密保存：设备本地派生密钥（PBKDF2），API Key 用 AES-GCM 加密后落盘；
//   · 落盘的是密文，绝不落明文 Key；
//   · 纯函数部分（deriveKey / encryptSecret / decryptSecret 的算法部分）可在 Node 下单测
//     （浏览器安全上下文必有全局 crypto.subtle；Node 19+ 亦有全局 crypto，
//      Node 18 没有——需要由调用方 setCryptoProvider(webcrypto) 注入，见文件末尾）。
//
// 本文件不碰 DOM、不碰存储：只提供算法原语，存储策略由 js/ai-ingest.js 负责。
//
// 安全边界（务必知悉）：
//   · WebCrypto 只在安全上下文可用：https:// 或 http://localhost。局域网 http 访问时
//     crypto.subtle 为 undefined，调用方必须据此拒绝保存 Key（js/ai-ingest.js 已处理）；
//   · 设备密钥种子与 salt 存本机，因此密文只在同一台设备/同一浏览器可解，
//     换设备需要重新填写 Key（跨设备不同步）；
//   · 本方案防的是「明文 Key 落在 localStorage / 备份文件里」，不等于防root 用户，
//     也不等于防浏览器扩展读取运行中的内存。

/** PBKDF2 迭代次数（OWASP 2023 建议 ≥ 600000 for SHA-256；此处取移动端可接受值）。 */
export var PBKDF2_ITERATIONS = 210000;

/** AES 密钥长度（bit）。 */
export var KEY_LENGTH = 256;

/** AES-GCM 推荐 IV 长度（byte）。 */
export var IV_LENGTH = 12;

/** 设备 salt 长度（byte）。 */
export var SALT_LENGTH = 16;

/** 设备种子长度（byte）。 */
export var SEED_LENGTH = 32;

/** 当前环境是否可用 WebCrypto（安全上下文判定）。 */
export function isCryptoAvailable() {
    try {
        var p = getCryptoProvider();
        return !!(p && p.subtle && typeof p.subtle.deriveKey === 'function');
    } catch (e) {
        return false;
    }
}

/**
 * WebCrypto 提供者。
 * 浏览器里就是全局 crypto；Node 19+ 同样是全局 crypto；
 * Node 18 没有全局 WebCrypto（globalThis.crypto 是 Node 19 才加的），
 * 需要由调用方用 setCryptoProvider(node:crypto 的 webcrypto) 注入。
 * 不在模块里静态 import 'node:crypto'——那会打断浏览器加载。
 */
var injectedProvider = null;

/** 注入 WebCrypto 实现；传 null 恢复用全局。 */
export function setCryptoProvider(provider) {
    injectedProvider = provider || null;
    return injectedProvider;
}

/** 取当前 WebCrypto 提供者；不可用时返回 null。 */
export function getCryptoProvider() {
    if (injectedProvider) return injectedProvider;
    var g = (typeof globalThis !== 'undefined') ? globalThis.crypto : null;
    return (g && typeof g.getRandomValues === 'function') ? g : null;
}

function getSubtle() {
    var provider = getCryptoProvider();
    if (!provider || !provider.subtle || typeof provider.subtle.deriveKey !== 'function') {
        throw new Error('当前环境不支持 WebCrypto（需要 https 或 localhost 安全上下文）');
    }
    return provider.subtle;
}

/** Uint8Array → base64（浏览器用 btoa，Node 用 Buffer）。 */
export function bytesToBase64(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof btoa === 'function') {
        var bin = '';
        for (var i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
        return btoa(bin);
    }
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(arr).toString('base64');
    }
    throw new Error('当前环境没有 base64 编码能力');
}

/** base64 → Uint8Array。 */
export function base64ToBytes(text) {
    var s = String(text == null ? '' : text);
    if (typeof atob === 'function') {
        var bin = atob(s);
        var out = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(s, 'base64'));
    }
    throw new Error('当前环境没有 base64 解码能力');
}

/** 生成随机字节。 */
export function randomBytes(length) {
    var len = length || IV_LENGTH;
    var out = new Uint8Array(len);
    var p = getCryptoProvider();
    if (p && typeof p.getRandomValues === 'function') {
        p.getRandomValues(out);
        return out;
    }
    throw new Error('当前环境没有安全随机数源');
}

/** 把任意输入规整成 Uint8Array（接受 ArrayBuffer / 数组 / 字符串）。 */
function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (Array.isArray(input)) return new Uint8Array(input);
    if (typeof input === 'string') return new TextEncoder().encode(input);
    throw new Error('无法识别的字节输入');
}

/**
 * 由设备种子 + salt 派生 AES-GCM 密钥。
 * @param {Uint8Array|ArrayBuffer|string} seed 设备种子
 * @param {Uint8Array|ArrayBuffer} salt 设备 salt
 * @param {number} iterations PBKDF2 迭代次数
 * @returns {Promise<CryptoKey>}
 */
export async function deriveKey(seed, salt, iterations) {
    var subtle = getSubtle();
    var base = await subtle.importKey('raw', toBytes(seed), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: toBytes(salt),
            iterations: Number(iterations) > 0 ? Number(iterations) : PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        base,
        { name: 'AES-GCM', length: KEY_LENGTH },
        true,
        ['encrypt', 'decrypt']
    );
}

/**
 * 用 AES-GCM 加密一段密钥。
 * @param {string} secret 明文（如 API Key）
 * @param {CryptoKey} key deriveKey 得到的密钥
 * @param {Uint8Array} [iv] 可选 IV（测试用；缺省随机生成）
 * @returns {Promise<{iv: string, data: string}>} base64 密文
 */
export async function encryptSecret(secret, key, iv) {
    var subtle = getSubtle();
    var ivBytes = iv ? toBytes(iv) : randomBytes(IV_LENGTH);
    var cipher = await subtle.encrypt(
        { name: 'AES-GCM', iv: ivBytes },
        key,
        new TextEncoder().encode(String(secret == null ? '' : secret))
    );
    return {
        iv: bytesToBase64(ivBytes),
        data: bytesToBase64(new Uint8Array(cipher))
    };
}

/**
 * 解密 AES-GCM 密文。
 * @param {{iv: string, data: string}} payload encryptSecret 的产物
 * @param {CryptoKey} key deriveKey 得到的密钥
 * @returns {Promise<string>} 明文
 */
export async function decryptSecret(payload, key) {
    var subtle = getSubtle();
    if (!payload || !payload.iv || !payload.data) {
        throw new Error('密文结构不完整');
    }
    var plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(payload.iv) },
        key,
        base64ToBytes(payload.data)
    );
    return new TextDecoder().decode(new Uint8Array(plain));
}

/**
 * 生成一份新的设备材料（seed + salt）。
 * @returns {Promise<{seed: string, salt: string}>} base64
 */
export async function generateDeviceMaterial() {
    return {
        seed: bytesToBase64(randomBytes(SEED_LENGTH)),
        salt: bytesToBase64(randomBytes(SALT_LENGTH))
    };
}
