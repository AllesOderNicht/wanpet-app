import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { PetProfileView, PetProfileRequest } from '../../../../packages/contracts/src/index';
import { Action, Copy, Empty, Page, colors, titleFont } from './shared';

type Props = {
  profile?: PetProfileView | null;
  busy?: boolean;
  onSave?: (request: PetProfileRequest) => Promise<void>;
  onChat?: () => void;
  close: () => void;
  closeLabel?: string;
};

export function PetProfilePage({ profile, onChat }: Props) {
  return (
    <Page
      title="认识这位小伙伴"
      subtitle="名字、记忆和习惯，在相处里慢慢形成"
      footer={onChat ? <Action label="在聊天里认识它" themeRole="primary" primary onPress={onChat} /> : undefined}>
      {!profile ? (
        <Empty icon="cat" title="资料还没送到">
          <Copy>小屋更新后，再来认识它。</Copy>
        </Empty>
      ) : (
        <View style={styles.content}>
          <View style={styles.nameCard}>
            <Image
              source={require('../../../../assets/ui/washi-v2/profile-wash.png')}
              resizeMode="stretch"
              accessible={false}
              style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
            />
            <Text style={styles.name}>{profile.nickname}</Text>
            <View style={styles.nameUnderline} />
            {!!profile.description && <Copy style={styles.description}>{profile.description}</Copy>}
          </View>
          <View style={styles.traitsCard}>
            <Copy style={styles.description}>
              {profile.temperament.curiosity > 0.5 ? '它对新事物有些好奇。' : '它更喜欢熟悉的日常。'}
              {'\n'}
              {profile.temperament.sociability > 0.5 ? '喜欢和你待在一起。' : '亲近也有自己的节奏。'}
            </Copy>
          </View>
          <Copy style={styles.hint}>
            想换个称呼，或纠正它记错的事，就直接告诉它。性格和习惯会随着长期相处缓慢变化。
          </Copy>
        </View>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  content: { gap: 14 },
  nameCard: {
    minHeight: 96,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.lift,
    padding: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  nameUnderline: {
    width: 48,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: colors.green,
    opacity: 0.45,
  },
  name: {
    fontFamily: titleFont,
    fontSize: 24,
    lineHeight: 32,
    color: colors.ink,
  },
  description: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    color: colors.ink,
  },
  traitsCard: {
    backgroundColor: colors.lift,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
  },
  hint: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    color: colors.muted,
  },
});
