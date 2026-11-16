import React,{type PropsWithChildren} from 'react';
import {StyleSheet,View,type StyleProp,type ViewStyle} from 'react-native';
import {colors,Icon,type IconName} from '../screens/shared';
import {WashiSurface} from './washi/WashiSurface';

const icons = {settings:'settings',chat:'chat',care:'paw',door:'home',home:'home',collection:'collection',bag:'bag'} as const satisfies Record<string, IconName>;

export function GlassIcon({name,size=22,selected=false}:{name:keyof typeof icons;size?:number;selected?:boolean}) {
 return <Icon name={icons[name]} size={size} color={selected?colors.green:colors.ink}/>;
}

export function GlassSurface({children,style}:PropsWithChildren<{style?:StyleProp<ViewStyle>}>) {
 const radius=StyleSheet.flatten(style)?.borderRadius??28;
 return <View style={[styles.shadow,style]}><WashiSurface tone="paper" style={{flex:1,borderRadius:radius,borderWidth:1.2,borderColor:'#f6e5bd'}}>{children}</WashiSurface></View>;
}
const styles=StyleSheet.create({shadow:{shadowColor:'#705335',shadowOffset:{width:0,height:2},shadowRadius:4,shadowOpacity:.12,elevation:2}});
