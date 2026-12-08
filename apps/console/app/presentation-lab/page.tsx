import { notFound } from 'next/navigation';
import { PresentationLab } from '../../components/presentation-lab';

export default function Page() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <PresentationLab />;
}
