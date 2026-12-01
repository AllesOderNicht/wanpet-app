import React from 'react';
import {StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {
  petHealthPercent,
  petSatietyPercent,
  petVitalityPercent,
  type CatLifeView,
} from '../../../../packages/contracts/src/index';
import {colors, titleFont} from '../screens/shared';

type Props = {
  life?: CatLifeView | null;
  health?: number;
  fullness?: number;
  compact?: boolean;
};

export function PetVitals({life, health, fullness, compact = false}: Props) {
  const {width, fontScale} = useWindowDimensions();
  const rows = [
    {label: '健康', amount: fullness === undefined || health === undefined ? petHealthPercent(life, health) : Math.round(health), color: '#6E9877'},
    {label: '活力', amount: petVitalityPercent(life), color: '#E5987B'},
    {label: '饱腹度', amount: fullness === undefined ? petSatietyPercent(life) : Math.round(fullness), color: '#78A7B5'},
  ];
  const panelWidth = Math.min(width - 96, 116 + 58 * fontScale);
  const labelWidth = (compact ? 38 : 48) * fontScale;
  const valueWidth = (compact ? 33 : 40) * fontScale;
  const stackTrack = compact && labelWidth + valueWidth + 60 > panelWidth;

  return (
    <View
      pointerEvents="none"
      style={[styles.rows, compact && styles.panel, compact && {width: panelWidth}]}>
      {rows.map(({label, amount, color}) => {
        const known = amount !== null && Number.isFinite(amount);
        const track = (
          <View style={[styles.track, compact && styles.thinTrack, stackTrack && styles.stackedTrack]}>
            {known && <View style={[styles.fill, {width: `${amount}%`, backgroundColor: color}]} />}
          </View>
        );
        return (
          <View
            key={label}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={label}
            accessibilityValue={known ? {min: 0, max: 100, now: amount} : {text: '暂无数据'}}
            style={[styles.row, stackTrack && styles.wrappedRow]}>
            <Text style={[styles.label, compact && styles.smallText, stackTrack ? styles.flexLabel : {width: labelWidth}]}>
              {label}
            </Text>
            {!stackTrack && track}
            <Text style={[styles.value, compact && styles.smallText, !stackTrack && {width: valueWidth}]}>
              {known ? `${amount}%` : '—'}
            </Text>
            {stackTrack && track}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: {gap: 8},
  panel: {
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: 'rgba(255, 250, 240, 0.94)',
  },
  row: {flexDirection: 'row', alignItems: 'center', gap: 6},
  wrappedRow: {flexWrap: 'wrap', rowGap: 2},
  label: {fontFamily: titleFont, fontSize: 13, color: colors.ink},
  flexLabel: {flex: 1},
  value: {fontFamily: titleFont, fontSize: 13, color: colors.muted, textAlign: 'right', fontVariant: ['tabular-nums']},
  smallText: {fontSize: 12},
  track: {flex: 1, height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: '#E8DECE'},
  thinTrack: {height: 5},
  stackedTrack: {flex: 0, width: '100%'},
  fill: {height: '100%', borderRadius: 4},
});
