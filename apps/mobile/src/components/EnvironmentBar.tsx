import React from 'react';
import {Image,type ImageSourcePropType} from 'react-native';
import type {EnvironmentView} from '../../../../packages/contracts/src/index';
import {Icon} from '../screens/shared';

const images:Record<string,ImageSourcePropType>={
 'clear-day':require('../../../../assets/weather/clear-day.png'),'clear-night':require('../../../../assets/weather/clear-night.png'),
 'cloudy-day':require('../../../../assets/weather/cloudy-day.png'),'cloudy-night':require('../../../../assets/weather/cloudy-night.png'),
 'rain-day':require('../../../../assets/weather/rain-day.png'),'rain-night':require('../../../../assets/weather/rain-night.png'),
 'snow-day':require('../../../../assets/weather/snow-day.png'),'snow-night':require('../../../../assets/weather/snow-night.png'),
};
export function WeatherVisual({environment,size=44}:{environment?:EnvironmentView;size?:number}){
 const source=environment?.weatherVisualKey?images[environment.weatherVisualKey]:undefined;
 return source?<Image source={source} resizeMode="contain" accessible={false} style={{width:size,height:size}}/>:<Icon name="refresh" size={size}/>;
}
export const weatherLabels={clear:'晴',partly_cloudy:'多云',overcast:'阴',rain:'下雨',snow:'下雪',thunderstorm:'雷暴',fog:'有雾',unknown:'天气待更新'};
export function weatherSummary(environment?:EnvironmentView){
 if(!environment)return '天气待更新';
 if(environment.weatherStatus==='disabled')return '天气同步未开启';
 if(environment.weatherStatus==='not_authorized')return '尚未授权城市';
 if(environment.weatherStatus==='unavailable')return '天气暂不可用';
 return weatherLabels[environment.weatherCode];
}
