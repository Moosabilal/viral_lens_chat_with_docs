import { connectDB } from "@/lib/server/db";

export interface IHealthRepository {
  checkConnection(): Promise<void>;
}

export class MongooseHealthRepository implements IHealthRepository {
  async checkConnection(): Promise<void> {
    await connectDB();
  }
}

export const healthRepository = new MongooseHealthRepository();
