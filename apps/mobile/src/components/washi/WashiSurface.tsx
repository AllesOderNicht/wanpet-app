import React, {type PropsWithChildren} from 'react';
import {Image, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';

export type WashiTone = 'paper' | 'sage' | 'peach' | 'blue';
const paper = require('../../../../../assets/ui/washi-v2/paper-ivory.png');
export const washiTones:Record<WashiTone,string> = {
  paper:'#fffaf0', sage:'#d9e0c6', peach:'#f8cdab', blue:'#e1edeb',
};

/** Quiet material only: readable text and hit areas remain native controls. */
export function WashiPaper({style,opacity=.64}:{style?:StyleProp<ViewStyle>;opacity?:number}) {
  return <View pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill,style]}>
    <Image source={paper} resizeMode="repeat" accessible={false} style={[StyleSheet.absoluteFill,{opacity}]}/>
  </View>;
}

export function WashiSurface({tone='paper',outline=false,style,children}:PropsWithChildren<{tone?:WashiTone;outline?:boolean;style?:StyleProp<ViewStyle>}>) {
  return <View style={[styles.surface,{backgroundColor:washiTones[tone]},outline&&styles.outline,style]}>
    <WashiPaper opacity={tone==='paper'?.55:.19}/>
    {children}
  </View>;
}

const styles=StyleSheet.create({
  surface:{position:'relative',overflow:'hidden',borderTopLeftRadius:25,borderTopRightRadius:27,borderBottomRightRadius:24,borderBottomLeftRadius:26},
  outline:{borderWidth:1,borderColor:'#96836c'},
});
