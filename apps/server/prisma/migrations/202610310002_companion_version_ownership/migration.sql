-- Same-owner/version constraints complement application authorization. Do not replace them with single-column FKs.
CREATE UNIQUE INDEX "Pet_id_playerId_key" ON "Pet"(id,"playerId");
CREATE UNIQUE INDEX "AppearanceVersion_id_petId_key" ON "AppearanceVersion"(id,"petId");
CREATE UNIQUE INDEX "ContentVersion_id_appearanceVersionId_key" ON "ContentVersion"(id,"appearanceVersionId");
ALTER TABLE "Player" ADD CONSTRAINT "Player_active_pet_owner" FOREIGN KEY ("activePetId",id) REFERENCES "Pet"(id,"playerId") ON DELETE RESTRICT;
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_pet_owner" FOREIGN KEY ("petId","playerId") REFERENCES "Pet"(id,"playerId") ON DELETE RESTRICT;
ALTER TABLE "PetState" ADD CONSTRAINT "PetState_appearance_owner" FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"(id,"petId") ON DELETE RESTRICT;
ALTER TABLE "PetCapability" ADD CONSTRAINT "PetCapability_appearance_owner" FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"(id,"petId") ON DELETE RESTRICT;
ALTER TABLE "PetCapability" ADD CONSTRAINT "PetCapability_content_appearance" FOREIGN KEY ("contentVersionId","appearanceVersionId") REFERENCES "ContentVersion"(id,"appearanceVersionId") ON DELETE RESTRICT;
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_appearance_owner" FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"(id,"petId") ON DELETE RESTRICT;
