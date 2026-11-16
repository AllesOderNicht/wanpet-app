import {DeviceEventEmitter,NativeModules} from 'react-native';
import { createSession, nativePlatform } from '../src/session/platform';
import { metroAssetUri } from '../src/game/dev-assets';

test('development image URLs preserve workspace asset paths through Metro', () => {
  const {URL} = require('node:url');
  const server = 'http://localhost:8089/';
  const resolved = metroAssetUri(server + 'assets/../../assets/weather/rain-day.png?platform=ios&hash=abc', server);
  const parsed = new URL(resolved);
  expect(parsed.pathname).toBe('/assets/');
  expect(parsed.searchParams.get('unstable_path')).toBe('../../assets/weather/rain-day.png');
  expect(parsed.searchParams.get('platform')).toBe('ios');
  expect(metroAssetUri('file:///app/weather/rain-day.png', server)).toBe('file:///app/weather/rain-day.png');
});

test('the native bridge preserves lazy constants and methods under the new architecture', async () => {
  const module = Object.create({
    getConstants: () => ({ apiBaseURL: 'http://127.0.0.1:3147/v1', resourcePath: '/qa/resources' }),
    newKey: () => 'a'.repeat(48), nowMilliseconds: () => 123,
    request: async () => ({ status: 200, body: '{}' }),
  });
  NativeModules.WanpetPlatform = module;
  const platform = nativePlatform();
  expect(platform.apiBaseURL).toBe('http://127.0.0.1:3147/v1');
  expect(platform.resourcePath).toBe('/qa/resources');
  expect(platform.newKey()).toBe('a'.repeat(48));
  expect(platform.nowMilliseconds()).toBe(123);
  await expect(platform.request('http://127.0.0.1:3147/v1', 'GET', {}, null)).resolves.toEqual({ status: 200, body: '{}' });
  expect(() => createSession(platform, true)).not.toThrow();
});

test('saving an image passes only its ID and current credential to the native method', async () => {
  const saveImage = jest.fn().mockResolvedValue(undefined);
  NativeModules.WanpetPlatform = Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'}),saveImage});
  const bridge = nativePlatform();
  await expect(bridge.saveImage!('12345678-1234-4234-8234-123456789abc','test-only')).resolves.toBeUndefined();
  expect(saveImage).toHaveBeenCalledWith('12345678-1234-4234-8234-123456789abc','test-only');
  saveImage.mockRejectedValueOnce({code:'PHOTO_PERMISSION_DENIED'});
  await expect(bridge.saveImage!('12345678-1234-4234-8234-123456789abc','test-only')).rejects.toThrow('PHOTO_PERMISSION_DENIED');
});

test('native city failures retain actionable error codes', async () => {
  const locateCity = jest.fn().mockRejectedValue({code:'LOCATION_TIMEOUT'});
  NativeModules.WanpetPlatform = Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'}),locateCity});
  await expect(nativePlatform().locateCity!()).rejects.toThrow('LOCATION_TIMEOUT');
});

test('chat streaming keeps credentials in start arguments and disposes native event subscriptions', async()=>{
 const startChatStream=jest.fn().mockResolvedValue(undefined),stopChatStream=jest.fn().mockResolvedValue(undefined),addListener=jest.fn(),removeListeners=jest.fn();
 NativeModules.WanpetPlatform=Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'}),startChatStream,stopChatStream,addListener,removeListeners});
 const bridge=nativePlatform(),received:unknown[]=[];
 const unsubscribe=bridge.onChatStream!(event=>received.push(event));
 await bridge.startChatStream!('connection-00000001','12345678-1234-4234-8234-123456789abc','test-only',42);
 expect(startChatStream).toHaveBeenCalledWith('connection-00000001','12345678-1234-4234-8234-123456789abc','test-only',42);
 const event={connectionId:'connection-00000001',seq:1,type:'lines',lines:['data: 猫🐈','']};
 DeviceEventEmitter.emit('WanpetChatStream',event);expect(received).toEqual([event]);
 unsubscribe();DeviceEventEmitter.emit('WanpetChatStream',{...event,seq:2});expect(received).toHaveLength(1);
 await bridge.stopChatStream!('connection-00000001');expect(stopChatStream).toHaveBeenCalledWith('connection-00000001');
 expect(addListener).toHaveBeenCalledWith('WanpetChatStream');expect(removeListeners).toHaveBeenCalledWith(1);
 startChatStream.mockRejectedValueOnce({code:'STREAM_LIMIT'});
 await expect(bridge.startChatStream!('connection-00000001','12345678-1234-4234-8234-123456789abc','test-only',0)).rejects.toThrow('STREAM_LIMIT');
});

test('an older native binary cannot advertise a partial streaming implementation',()=>{
 NativeModules.WanpetPlatform=Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'}),startChatStream:jest.fn()});
 const bridge=nativePlatform();expect(bridge.startChatStream).toBeUndefined();expect(bridge.stopChatStream).toBeUndefined();expect(bridge.onChatStream).toBeUndefined();
});

test('native timing persistence forwards only metadata and keeps its supplied wallclock',async()=>{
 const recordChatTiming=jest.fn().mockResolvedValue(undefined);
 NativeModules.WanpetPlatform=Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'}),recordChatTiming});
 const bridge=nativePlatform(),metadata={stage:'ui_commit',trace:'232a373eb43a',timestampMs:1234,elapsedMs:56,chars:10};
 expect(typeof bridge.recordChatTiming).toBe('function');
 await bridge.recordChatTiming!(metadata);expect(recordChatTiming).toHaveBeenCalledWith(metadata);
 recordChatTiming.mockRejectedValueOnce({code:'INVALID_CHAT_TIMING'});
 await expect(bridge.recordChatTiming!({...metadata,text:'private'})).rejects.toThrow('INVALID_CHAT_TIMING');
 delete NativeModules.WanpetPlatform;
 NativeModules.WanpetPlatform=Object.create({getConstants:()=>({apiBaseURL:'https://example.test/v1',resourcePath:'/app'})});
 expect(nativePlatform().recordChatTiming).toBeUndefined();
});
