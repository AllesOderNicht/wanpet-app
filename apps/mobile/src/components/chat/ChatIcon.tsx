import React from 'react';
import {View} from 'react-native';
import {colors,Icon} from '../../screens/shared';

export type ChatIconName='plus'|'send'|'stop'|'mic'|'close'|'back'|'more'|'down'|'photo'|'camera'|'paint'|'download';

export function ChatIcon({name,color=colors.ink,size=22}:{name:ChatIconName;color?:string;size?:number}){
 if(name==='download')return <View style={{width:size,height:size,alignItems:'center'}}><View style={{transform:[{rotate:'180deg'}]}}><Icon name="send" color={color} size={size*.8}/></View><View style={{width:size*.8,height:size*.2,borderColor:color,borderWidth:1.5,borderTopWidth:0,borderBottomLeftRadius:2,borderBottomRightRadius:2}}/></View>;
 return <Icon name={name} color={color} size={size}/>;
}
