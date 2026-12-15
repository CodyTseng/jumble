import AccountDataLoading from '@/components/AccountDataLoading'
import { useFavoriteRelays } from '@/providers/FavoriteRelaysProvider'
import { useTranslation } from 'react-i18next'
import AddNewRelay from './AddNewRelay'
import AddNewRelaySet from './AddNewRelaySet'
import FavoriteRelayList from './FavoriteRelayList'
import { RelaySetsSettingComponentProvider } from './provider'
import RelaySetList from './RelaySetList'

export default function FavoriteRelaysSetting() {
  const { t } = useTranslation()
  const { isLoadingFavorites, isLoadingRelaySets } = useFavoriteRelays()
  const loading = <div className="text-muted-foreground text-center text-sm">{t('loading...')}</div>
  if (isLoadingFavorites) return <AccountDataLoading />

  return (
    <RelaySetsSettingComponentProvider>
      <div className="space-y-4">
        {isLoadingRelaySets ? (
          loading
        ) : (
          <>
            <RelaySetList />
            <AddNewRelaySet />
          </>
        )}
        <FavoriteRelayList />
        <AddNewRelay />
      </div>
    </RelaySetsSettingComponentProvider>
  )
}
