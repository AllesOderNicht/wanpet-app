import {useContext, useEffect, useState} from 'react';
import {AccessibilityInfo, AppState} from 'react-native';
import {PanelContext} from './PanelContext';

export function useReducedMotion(initiallyReduced = false){
 const preference=useContext(PanelContext).reduced;
 const[reduced,setReduced]=useState(initiallyReduced);
 useEffect(()=>{
  let alive=true,changed=false;
  const listener=AccessibilityInfo.addEventListener('reduceMotionChanged',value=>{changed=true;if(alive)setReduced(value);});
  void AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(alive&&!changed)setReduced(value);}).catch(()=>{});
  return()=>{alive=false;listener.remove();};
 },[]);
 return reduced||!!preference;
}
export function useAnimationAllowed(){
 const reduced=useReducedMotion(true),[active,setActive]=useState(AppState.currentState==='active');
 useEffect(()=>{const listener=AppState.addEventListener('change',state=>setActive(state==='active'));return()=>listener.remove();},[]);
 return !reduced&&active;
}
