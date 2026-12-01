import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export const MIGRATION = '202610290002_email_persistent_sessions';
export const MIGRATIONS = ['202610170001_backend_foundation', '202610170002_trip_loop', '202610230001_cat_life', '202610230002_pet_chat', '202610230003_memory_task_generation', '202610230004_pet_images', '202610290001_pet_profile', MIGRATION, '202610300001_ark_memory_reindex', '202610300001_companion_foundation', '202610300002_companion_ownership', '202610310001_companion_memory_guard', '202610310002_companion_version_ownership', '202610310003_companion_relations', '202610310004_chat_expressions', '202610310005_pet_utterances', '202611050001_adaptive_life_schedule', '202611060001_chat_expression_decisions', '202611260001_pet_lifetime', '202611260002_life_events', '202611260003_pet_birth', '202611260004_event_evidence', '202611260005_pet_art_evidence_cursor', '202611260006_pet_art_billing', '202611260007_event_chat_evidence', '202611260008_pet_temperament', '202612010001_interrupted_postcard_charges'];
@Injectable()
export class Database extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() { await this.$disconnect(); }
}
export type Transaction = Prisma.TransactionClient;
export async function databaseNow(db: Transaction): Promise<Date> {
  // CURRENT_TIMESTAMP is the transaction start, which can precede a long account-lock wait.
  const rows = await db.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
  return rows[0]!.now;
}
