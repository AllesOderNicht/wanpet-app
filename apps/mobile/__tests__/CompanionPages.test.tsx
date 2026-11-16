import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import {AppState,Linking} from 'react-native';
import {CompanionRecords,EnvironmentPage} from '../src/screens/CompanionPages';
import type {Session} from '../src/session/Session';
import type {PlatformBridge} from '../src/session/platform';

const label='授权并同步所在城市';
const city={name:'杭州',countryCode:'CN',latitude:30.27,longitude:120.15};
const mounted:Renderer.ReactTestRenderer[]=[];
const button=(tree:Renderer.ReactTestRenderer,text=label)=>tree.root.findAll(node=>node.props.accessibilityLabel===text&&typeof node.props.onPress==='function')[0];
const tap=(tree:Renderer.ReactTestRenderer)=>{const hit=button(tree);hit.props.onPressIn();hit.props.onPressOut();hit.props.onPress();};

async function render(locateCity:jest.Mock,environmentWrite=jest.fn(async()=>{})){
 const session={state:{account:{id:'owner'},companion:undefined,environmentPending:false},environmentWrite} as unknown as Session;
 const platform={locateCity} as unknown as PlatformBridge;
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<EnvironmentPage session={session} platform={platform} close={()=>{}}/>);});
 mounted.push(tree);
 return {tree,environmentWrite};
}

beforeEach(()=>{AppState.currentState='active';});
afterEach(async()=>{await act(async()=>mounted.splice(0).forEach(tree=>tree.unmount()));});

test('authorization locks synchronously before busy renders and stays locked through the environment write',async()=>{
 let locate!: (value:typeof city)=>void;
 let saved!: ()=>void;
 const locateCity=jest.fn(()=>new Promise<typeof city>(resolve=>{locate=resolve;}));
 const environmentWrite=jest.fn(()=>new Promise<void>(resolve=>{saved=resolve;}));
 const {tree}=await render(locateCity,environmentWrite);
 const activate=button(tree).props.onPress;
 await act(async()=>{activate();activate();});
 expect(locateCity).toHaveBeenCalledTimes(1);
 expect(environmentWrite).not.toHaveBeenCalled();
 expect(button(tree,'正在获取城市…').props.accessibilityState).toEqual({disabled:true,busy:true});
 expect(tree.root.findAllByProps({accessibilityRole:'progressbar'}).length).toBeGreaterThan(0);
 await act(async()=>{locate(city);});
 expect(environmentWrite).toHaveBeenCalledTimes(1);
 expect(environmentWrite).toHaveBeenCalledWith(expect.objectContaining({expectedRevision:0,city}));
 expect(button(tree,'正在同步城市…').props.disabled).toBe(true);
 await act(async()=>{saved();});
 expect(button(tree).props.disabled).toBe(false);expect(tree.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
});

test('a location failure releases the authorization lock so the user can retry',async()=>{
 const locateCity=jest.fn().mockRejectedValueOnce(new Error('LOCATION_DENIED')).mockResolvedValue(city);
 const {tree,environmentWrite}=await render(locateCity);
 await act(async()=>tap(tree));
 expect(environmentWrite).not.toHaveBeenCalled();
 expect(JSON.stringify(tree.toJSON())).toContain('定位没有获准');
 expect(button(tree).props.disabled).toBe(false);
 await act(async()=>tap(tree));
 expect(locateCity).toHaveBeenCalledTimes(2);
 expect(environmentWrite).toHaveBeenCalledTimes(1);
});

test('an environment save failure releases the same lock for a later retry',async()=>{
 const locateCity=jest.fn().mockResolvedValue(city);
 const environmentWrite=jest.fn().mockRejectedValueOnce(new Error('NETWORK')).mockResolvedValue(undefined);
 const {tree}=await render(locateCity,environmentWrite);
 await act(async()=>tap(tree));
 expect(JSON.stringify(tree.toJSON())).toContain('这次没能更新');
 expect(button(tree).props.disabled).toBe(false);
 await act(async()=>tap(tree));
 expect(locateCity).toHaveBeenCalledTimes(2);
 expect(environmentWrite).toHaveBeenCalledTimes(2);
});

test.each(['LOCATION_DENIED','LOCATION_SERVICES_DISABLED'])('%s offers system settings without recording a city',async code=>{
 const settings=jest.spyOn(Linking,'openSettings').mockResolvedValue(undefined);
 const {tree,environmentWrite}=await render(jest.fn().mockRejectedValue(new Error(code)));
 await act(async()=>tap(tree));expect(environmentWrite).not.toHaveBeenCalled();
 expect(button(tree,'打开系统设置')).toBeDefined();
 await act(async()=>button(tree,'打开系统设置').props.onPress());expect(settings).toHaveBeenCalledTimes(1);
 settings.mockRestore();
});

test.each([['LOCATION_TIMEOUT','定位超时'],['CITY_NOT_FOUND','识别所在城市']])('%s explains the failure and permits retry',async(code,message)=>{
 const locateCity=jest.fn().mockRejectedValueOnce(new Error(code)).mockResolvedValue(city);
 const {tree}=await render(locateCity);
 await act(async()=>tap(tree));expect(JSON.stringify(tree.toJSON())).toContain(message);expect(button(tree).props.disabled).toBe(false);
 await act(async()=>tap(tree));expect(locateCity).toHaveBeenCalledTimes(2);
});

test('a confirmed city with no weather shows pending weather rather than repeating authorization',async()=>{
 const session={state:{account:{id:'owner'},companion:{environment:{localDate:'2026-11-02',localTime:'08:00:00',timezone:'Asia/Shanghai',consent:'granted',cityLabel:'杭州',weatherCode:'unknown',temperatureC:null}}}} as unknown as Session;
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<EnvironmentPage session={session} platform={{locateCity:jest.fn()} as unknown as PlatformBridge} close={()=>{}}/>);});mounted.push(tree);
 expect(JSON.stringify(tree.toJSON())).toContain('城市已同步，天气待更新');expect(button(tree)).toBeUndefined();
});
test.each([['disabled','天气服务暂未开启'],['unavailable','稍后会自动重试']])('%s explains weather separately from successful city authorization',async(weatherStatus,detail)=>{
 const environment={localDate:'2026-11-02',localTime:'08:00:00',timezone:'Asia/Shanghai',consent:'granted',cityLabel:'杭州',weatherCode:'unknown',temperatureC:null,weatherStatus};
 const locateCity=jest.fn(),session={state:{account:{id:'owner'},companion:{environment}}} as unknown as Session;
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<EnvironmentPage session={session} platform={{locateCity} as unknown as PlatformBridge} close={()=>{}}/>);});
 mounted.push(tree);
 expect(JSON.stringify(tree.toJSON())).toContain(detail);
 expect(button(tree)).toBeUndefined();expect(locateCity).not.toHaveBeenCalled();
});
test('a failed weather refresh keeps the original model timestamp and cached weather visible',async()=>{
 const environment={localDate:'2026-11-02',localTime:'08:00:00',timezone:'Asia/Shanghai',consent:'granted',cityLabel:'杭州',weatherCode:'rain',temperatureC:18,weatherStatus:'unavailable',asOf:'2026-11-01T23:00:00Z',freshness:'stale'};
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<EnvironmentPage session={{state:{companion:{environment}}} as Session} platform={{} as PlatformBridge} close={()=>{}}/>);});mounted.push(tree);
 const output=JSON.stringify(tree.toJSON());
 expect(output).toContain('天气资料时间');expect(output).toContain('下雨');expect(output).toContain('待更新');expect(output).toContain('稍后会自动重试');
});

test('living journal displays a loader only until the initial read settles',async()=>{
 const resolvers:Array<(value:unknown)=>void>=[];
 const session={state:{snapshot:{pet:{id:'cat'}}},chatRead:()=>new Promise(resolve=>resolvers.push(resolve))} as unknown as Session;
 let tree!:Renderer.ReactTestRenderer;
 await act(async()=>{tree=Renderer.create(<CompanionRecords session={session} close={()=>{}} chat={()=>{}}/>);});
 mounted.push(tree);
 expect(tree.root.findAllByProps({accessibilityRole:'progressbar',accessibilityLabel:'正在读取生活记录'}).length).toBeGreaterThan(0);
 expect(JSON.stringify(tree.toJSON())).not.toContain('发生过的小事会留在这里');
 await act(async()=>{for(const resolve of resolvers)resolve({items:[]});});
 expect(tree.root.findAllByProps({accessibilityRole:'progressbar'})).toHaveLength(0);
 expect(JSON.stringify(tree.toJSON())).toContain('发生过的小事会留在这里');
});
