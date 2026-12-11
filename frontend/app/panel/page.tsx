import { headers } from 'next/headers';
import { StandalonePanelView } from '@/components/app/standalone-panel-view';
import { getAppConfig } from '@/lib/utils';

export default async function PanelPage() {
  const hdrs = await headers();
  const appConfig = await getAppConfig(hdrs);
  return <StandalonePanelView appConfig={appConfig} />;
}
