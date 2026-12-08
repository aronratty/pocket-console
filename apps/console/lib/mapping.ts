// What each phone gesture does on the console. Change names here; the controller only ever reports gestures.
export const gestures = [
  { id: 'MOVE', phone: 'Left thumb drag', menu: 'Move the cursor', game: 'Move' },
  { id: 'LOOK', phone: 'Right thumb drag', menu: 'Move the cursor', game: 'Aim. Let go to fire' },
  { id: 'UTILITY', phone: 'Left thumb tap', menu: 'Select', game: 'Dash or sprint' },
  { id: 'ZOOM', phone: 'Left thumb hold', menu: '', game: 'Focus and steady aim' },
  { id: 'SHOOT', phone: 'Right thumb tap', menu: '', game: 'Auto-aim shot, steal or block' },
  { id: 'SUPER', phone: 'Right thumb double tap', menu: '', game: 'Super ability' },
  { id: 'DUAL', phone: 'Both thumbs at once', menu: 'Home', game: 'Quick menu / Resume' },
] as const;
export const playerColors = ['#d6fb70', '#a89bff', '#ffab80', '#78d9eb'];
export const CURSOR_SPEED = 1150; // px per second at full stick
