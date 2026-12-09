import { DeliveryHeader } from '../../shell/DeliveryHeader';

export default function DeliveryLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <DeliveryHeader />
      {children}
    </>
  );
}
