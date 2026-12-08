import type { Metadata } from 'next';
import './globals.css';
import './knockout.css';
import './blacktop.css';
import './pocket-os.css';
export const metadata: Metadata = { title: 'Pocket Console', description: 'Turn your laptop into a console and your phone into a controller.' };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
