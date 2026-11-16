import {useEffect,useState} from 'react';
import {Animated,Easing} from 'react-native';
import {useReducedMotion} from '../useMotionPreference';
export {useReducedMotion,useAnimationAllowed} from '../useMotionPreference';

export function useMenuReveal(open:boolean){
 const reduced=useReducedMotion(),[progress]=useState(()=>new Animated.Value(open?1:0));
 useEffect(()=>{progress.stopAnimation();if(reduced){progress.setValue(open?1:0);return;}Animated.timing(progress,{toValue:open?1:0,duration:180,easing:Easing.out(Easing.quad),useNativeDriver:true}).start();return()=>progress.stopAnimation();},[open,progress,reduced]);
 return {opacity:progress,transform:[{translateY:progress.interpolate({inputRange:[0,1],outputRange:[4,0]})}]};
}
