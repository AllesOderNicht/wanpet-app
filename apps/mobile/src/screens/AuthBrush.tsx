import React from 'react';
import Svg, { Path } from 'react-native-svg';

type Props = {
  d: string;
  viewBox: string;
  fill: string;
  width: number;
  height: number;
};

export function AuthBrush({ d, viewBox, fill, width, height }: Props) {
  return (
    <Svg
      width={width}
      height={height}
      viewBox={viewBox}
      preserveAspectRatio="none"
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={d} fill={fill} fillRule="evenodd" />
    </Svg>
  );
}
