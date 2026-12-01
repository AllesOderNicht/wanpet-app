import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Image, StyleSheet, View, type ImageSourcePropType} from 'react-native';
import type {ChatBuiltinExpressionKey, ChatExpressionView} from '../../../../../packages/contracts/src/index';
import type {Session} from '../../session/Session';
import {useAnimationAllowed} from './ChatMotion';

type Artwork = {gif: ImageSourcePropType; poster: ImageSourcePropType};
const artwork: Record<ChatBuiltinExpressionKey, Artwork> = {
  calm: {gif: require('../../../../../assets/ui/chat-pet-gifs/calm.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/calm.png')},
  happy: {gif: require('../../../../../assets/ui/chat-pet-gifs/happy.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/happy.png')},
  curious: {gif: require('../../../../../assets/ui/chat-pet-gifs/curious.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/curious.png')},
  thinking: {gif: require('../../../../../assets/ui/chat-pet-gifs/thinking.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/thinking.png')},
  sad: {gif: require('../../../../../assets/ui/chat-pet-gifs/sad.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/sad.png')},
  sleepy: {gif: require('../../../../../assets/ui/chat-pet-gifs/sleepy.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/sleepy.png')},
  shy: {gif: require('../../../../../assets/ui/chat-pet-gifs/shy.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/shy.png')},
  surprised: {gif: require('../../../../../assets/ui/chat-pet-gifs/surprised.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/surprised.png')},
  loving: {gif: require('../../../../../assets/ui/chat-pet-gifs/loving.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/loving.png')},
  worried: {gif: require('../../../../../assets/ui/chat-pet-gifs/worried.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/worried.png')},
  proud: {gif: require('../../../../../assets/ui/chat-pet-gifs/proud.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/proud.png')},
  playful: {gif: require('../../../../../assets/ui/chat-pet-gifs/playful.gif'), poster: require('../../../../../assets/ui/chat-pet-gifs/posters/playful.png')},
};
type Builtin = {id: string; identity: string; custom: false; art: Artwork};
type Download = {id: string; identity: string; custom: true; frames: ImageSourcePropType[]; durations: number[]; loaded: Set<number>; failed: boolean};
type Face = Builtin | Download;
function builtin(identity: string, key: string): Builtin {
  const known = Object.hasOwn(artwork, key) ? key as ChatBuiltinExpressionKey : 'calm';
  return {id: `${identity}:builtin:${known}`, identity, custom: false, art: artwork[known]};
}

function BuiltinImage({art, animate}: {art: Artwork; animate: boolean}) {
  const [failed, setFailed] = useState(false);
  const moving = animate && !failed;
  // Replacing the drawable also stops its native decoder when motion is disabled or the page is hidden.
  return <Image key={moving ? 'gif' : 'poster'} source={moving ? art.gif : art.poster} resizeMode="contain" fadeDuration={0}
    onError={moving ? () => setFailed(true) : undefined} style={styles.pet}/>;
}

function RemoteFrames({face, shown, animate, ready}: {face: Download; shown: boolean; animate: boolean; ready: (face: Download) => void}) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (!shown || !animate || face.frames.length < 2) return;
    let frame = 0, timer: ReturnType<typeof setTimeout>;
    function next() {
      timer = setTimeout(() => { frame = (frame + 1) % face.frames.length; setIndex(frame); next(); }, face.durations[frame] ?? 1800);
    }
    next();
    return () => clearTimeout(timer);
  }, [face, shown, animate]);
  return <View style={styles.pet}>{face.frames.map((source, i) => <Image key={i} source={source} resizeMode="contain"
    onLoad={() => { face.loaded.add(i); if (!face.failed && face.loaded.size === face.frames.length) ready(face); }}
    onError={() => { face.failed = true; }} style={[styles.pet, {opacity: shown && i === (animate ? index : 0) ? 1 : 0}]}/>)}</View>;
}

export function ChatPet({session, expression, active = true}: {session: Session; expression?: ChatExpressionView | null; active?: boolean}) {
  const animate = useAnimationAllowed() && active;
  const identity = `${session.state?.account?.id ?? ''}:${session.state?.snapshot?.pet.id ?? ''}`;
  const key = expression?.key ?? 'calm', frames = expression?.frames;
  const frameIds = frames?.map(item => item.id).join(',') ?? '', durations = expression?.frameDurationsMs.join(',') ?? '';
  const fallback = useMemo(() => builtin(identity, 'calm'), [identity]);
  const personal = session.state?.appearance;
  const requested = useMemo<Face>(() => {
    if (personal) {
      const art = personal.expressions?.[key] ?? personal;
      return {id: art.gifPath, identity, custom:false, art:{gif:session.personalArtSource(art.gifPath),poster:session.personalArtSource(art.posterPath)}};
    }
    if (!frames?.length) return builtin(identity, key);
    // Stored custom faces can have the same key as a packaged GIF; their frame IDs own this presentation.
    return {id: `${identity}:remote:${expression!.id}:${frameIds}:${durations}`, identity, custom: true,
      frames: frames.map(item => session.imageSource(item.id, false)), durations: expression!.frameDurationsMs, loaded: new Set(), failed: false};
  }, [session, identity, personal, expression?.id, key, frameIds, durations]);
  const [ready, setReady] = useState<Face>(() => requested.custom ? fallback : requested);
  const latest = useRef(requested); latest.current = requested;
  useEffect(() => { if (!requested.custom) setReady(requested); }, [requested]);
  const displayed = requested.custom ? (ready.identity === identity ? ready : fallback) : requested;
  const faces = requested.custom && requested !== displayed ? [displayed, requested] : [displayed];
  return <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.anchor}>
    {(!session.state?.lifetime || session.state.lifetime.origin !== 'birth' || personal) && faces.map(face => face.custom
      ? <RemoteFrames key={face.id} face={face} shown={face === displayed} animate={animate}
          ready={loaded => { if (latest.current === loaded) setReady(loaded); }}/>
      : <BuiltinImage key={face.id} art={face.art} animate={animate}/>)}
  </View>;
}
const styles = StyleSheet.create({
  anchor: {position: 'absolute', left: 14, top: -52, width: 72, height: 62, zIndex: 2},
  pet: {position: 'absolute', left: 0, top: 0, width: '100%', height: '100%'},
});
