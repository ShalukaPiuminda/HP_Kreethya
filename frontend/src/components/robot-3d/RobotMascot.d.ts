import React from 'react';

export interface RobotMascotProps {
  size?: number;
  accent?: string;
  interactive?: boolean;
  shadow?: boolean;
  autoWave?: boolean;
  jetpack?: boolean;
  jetColor?: string;
  control?: any;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e?: any) => void;
}

declare const RobotMascot: React.FC<RobotMascotProps>;

export default RobotMascot;

