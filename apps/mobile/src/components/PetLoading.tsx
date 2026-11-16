import React, {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {useAnimationAllowed} from './useMotionPreference';

export const PET_LOADING_WIDTH = 160;
export const PET_LOADING_BACKGROUND = '#FFFAF1';
const animation = require('../../../../assets/ui/loading/pet-parade.gif');
const poster = require('../../../../assets/ui/loading/pet-parade-poster.png');

type Props = {size?: number; active?: boolean; accessibilityLabel?: string; onReady?: () => void};

/** The parent owns the operation. Only the launch screen uses onReady to release native artwork. */
export function PetLoading({size = PET_LOADING_WIDTH, active = true, accessibilityLabel = '正在加载', onReady}: Props) {
  const moving = useAnimationAllowed() && active;
  const [gifLoaded, setGifLoaded] = useState(false);
  const notified = useRef(false);
  const notify = useCallback(() => {
    if (onReady && !notified.current) {
      notified.current = true;
      onReady();
    }
  }, [onReady]);
  const showGif = moving && gifLoaded;
  useLayoutEffect(() => {
    if (!moving) setGifLoaded(false);
    // The GIF decodes while hidden. Its visible style must be committed before native hands off.
    if (showGif) notify();
  }, [moving, showGif, notify]);
  return <View accessible accessibilityRole="progressbar" accessibilityState={{busy: true}}
    accessibilityLabel={accessibilityLabel} pointerEvents="none"
    style={{width: size, height: size * 112 / 384}}>
    <Image accessible={false} source={poster} resizeMode="contain" fadeDuration={0}
      onLoad={onReady ? notify : undefined} style={[styles.image, showGif && styles.invisible]}/>
    {moving &&
      <Image accessible={false} source={animation} resizeMode="contain" fadeDuration={0}
        onLoad={() => setGifLoaded(true)} onError={() => setGifLoaded(false)}
        style={[styles.image, !showGif && styles.invisible]}/>}
  </View>;
}

const styles = StyleSheet.create({
  image: {position: 'absolute', width: '100%', height: '100%'},
  invisible: {opacity: 0},
});
