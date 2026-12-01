import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export const MIGRATION = '202612010002_mysql_baseline';
export const MIGRATIONS = [MIGRATION, '202612010003_media_purge'];
@Injectable()
export class Database extends PrismaClient implements OnModuleDestroy {
  constructor(options: Prisma.PrismaClientOptions = {}) {
    // A waiter must observe the preceding account or budget transaction after obtaining its lock.
    super({
      ...options,
      transactionOptions: { isolationLevel: 'ReadCommitted', ...options.transactionOptions },
    });
  }
  async onModuleDestroy() { await this.$disconnect(); }
}
export type Transaction = Prisma.TransactionClient;
export async function databaseNow(db: Transaction): Promise<Date> {
  // Read the server clock after acquiring the relevant row lock.
  const rows = await db.$queryRaw<Array<{ now: Date }>>`SELECT UTC_TIMESTAMP(3) AS now`;
  return rows[0]!.now;
}
