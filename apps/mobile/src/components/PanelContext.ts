import {createContext, type ReactNode} from 'react';

export const PanelContext = createContext<{
  close?: () => void;
  back?: () => void;
  notice?: ReactNode;
  maxHeight: number;
  fullScreen?: boolean;
  sheet?: boolean;
  reduced?: boolean;
}>({ maxHeight: 660 });
