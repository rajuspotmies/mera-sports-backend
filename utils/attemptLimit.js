import { redis, isRedisReady } from "../config/redisClient.js";

// "At most `max` of these per `windowSeconds`", counted in Redis when it is up
// and in this process otherwise.
const memory = new Map();

const memoryHit = (key, windowSeconds) => {
    const now = Date.now();
    if (memory.size > 5000) for (const [k, v] of memory) if (v.until <= now) memory.delete(k);
    const entry = memory.get(key);
    if (!entry || entry.until <= now) {
        memory.set(key, { count: 1, until: now + windowSeconds * 1000 });
        return 1;
    }
    return ++entry.count;
};

/** Counts one attempt. False once `max` has been passed inside the window. */
export const takeAttempt = async (key, max, windowSeconds) => {
    const name = `limit:${key}`;
    if (isRedisReady()) {
        try {
            const count = await redis.incr(name);
            if (count === 1) await redis.expire(name, windowSeconds);
            return count <= max;
        } catch (err) {
            console.warn(`Attempt limit: Redis failed, counting in memory (${err.message})`);
        }
    }
    return memoryHit(name, windowSeconds) <= max;
};

export const clearAttempts = async (key) => {
    const name = `limit:${key}`;
    memory.delete(name);
    if (isRedisReady()) {
        try { await redis.del(name); } catch { /* expires by itself */ }
    }
};
