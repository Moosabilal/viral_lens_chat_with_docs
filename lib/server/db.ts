import mongoose from "mongoose";
import { loadEnvFiles } from "./env";
import { ConfigError } from "./errors";

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

declare global {
  // eslint-disable-next-line no-var
  var __mongooseCache: MongooseCache | undefined;
}

const cache: MongooseCache = globalThis.__mongooseCache ?? {
  conn: null,
  promise: null,
};
globalThis.__mongooseCache = cache;

export async function connectDB(): Promise<typeof mongoose> {
  if (!process.env.MONGODB_URI?.trim()) {
    loadEnvFiles();
  }
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new ConfigError(
      "MONGODB_URI is not configured. Paste your MongoDB connection string into .env.",
    );
  }

  if (cache.conn && mongoose.connection.readyState === 1) {
    return cache.conn;
  }

  if (!cache.promise) {
    cache.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        maxPoolSize: 10,
      })
      .then((m) => m)
      .catch((err) => {
        cache.promise = null;
        throw err;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

export async function getGridFSBucket() {
  const conn = await connectDB();
  const db = conn.connection.db;
  if (!db) {
    throw new Error("MongoDB database handle is unavailable.");
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: "uploads" });
}
