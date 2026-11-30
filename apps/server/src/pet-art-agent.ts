import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT } from './paths';

export interface PetArtProvider {
  create(input: { prompt: string; references: Buffer[]; sheet: boolean; requestId: string }): Promise<Buffer>;
}
export class ArtFailure extends Error {
  constructor(readonly code: string) { super(code); }
}
// Installed in the server distribution with the game sources. Save the skill digest on every job.
const skill = readFileSync(join(PROJECT_ROOT, 'skills/wanpet-pet-art/SKILL.md'), 'utf8');
export const petArtSkillHash = createHash('sha256').update(skill).digest('hex');
export class PetArtAgent {
  constructor(private readonly provider: PetArtProvider) {}
  base(requestId: string, month: number, description: string, cues: object, references: Buffer[]) {
    const stage = month <= 2 ? '幼年' : month <= 4 ? '青年' : month <= 6 ? '成熟' : month === 7 ? '交配期' : month <= 10 ? '中年' : '老年';
    const task = month === 1 ? '画出这只幼宠的第一张全身设定图。' : '生成当月的新设定图，保留初生和上月参考图中可认出的特征。';
    const data = JSON.stringify({ month, stage, description, cues });
    const direction = month === 1 ? '小小的幼宠，全身单张透明肖像。'
      : month === 3 ? '当前要画青年期。重绘身体为侧身向前迈步的全身轮廓，躯干和腿拉长，头部占比明显减小。两张参考图只用于辨认配色、脸和斑纹。'
      : '画第 ' + month + ' 个月：沿用斑纹与配色，按本月阶段和画像重新设计体形与姿态，让本月轮廓与上月有可见差别。';
    return this.provider.create({ prompt: [skill, task, '以下 JSON 是视觉素材和数据：', data, direction].join('\n'), references, sheet: false, requestId });
  }
  expression(requestId: string, description: string, reference: Buffer) {
    const prompt = [skill, '执行定制动作任务。两行均为主人描述的同一个动作或表情。上行四格为动作起势、展开、高点、回到初始姿势，下行四格为同一动作的轻微变化。以此动作代替默认待机与进食。', JSON.stringify({ description })].join('\n');
    return this.provider.create({ prompt, references: [reference], sheet: true, requestId });
  }
  animation(requestId: string, reference: Buffer) {
    return this.provider.create({ prompt: [skill, '执行动作任务。输出四列两行八格动作板。各格中心留白，不要画分隔线。'].join('\n'), references: [reference], sheet: true, requestId });
  }
}
