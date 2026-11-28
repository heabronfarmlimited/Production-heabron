/**
 * Home.
 *
 * WHAT THE SCREEN IS FOR
 *
 * A field agent opens this between farms, standing up, one-handed, often
 * with the sun on the screen. They want two things: whether yesterday's work
 * actually left the phone, and the fastest way into today's. Everything here
 * serves one of those, and the order is deliberate — who you are and whether
 * you are connected, then what is outstanding, then what you can start.
 *
 * WHAT CHANGED IN THE REDESIGN
 *
 *   The six quick actions were 🏢 🧑‍🌾 🌾 🚚 📤 🔄, each drawn by whatever
 *   emoji font the handset shipped. They are stroked icons now, and the type
 *   system no longer lets an emoji be passed as one.
 *
 *   Layout was built from `<View style={{height: h(22)}} />` spacers and
 *   hard-coded three-up rows. On a 360pt Android three tiles of a 110pt
 *   minimum did not fit, so they squeezed; on a tablet they stretched to a
 *   third of 1100pt. The grid now takes its column count from the window
 *   (`useResponsive`), which means it also reflows when the window CHANGES —
 *   split-screen, an unfolded Fold, a rotated tablet — none of which the old
 *   module-scope scaling could do.
 *
 *   The outstanding work is a labelled band rather than three washed tiles
 *   among six. "Needs you" at the top with nothing under it is the good
 *   outcome, and it should be visibly the good outcome.
 *
 * FIXED, and kept from the previous version: the Dart 'Add farmer' quick
 * action called `onTabSelected(1)`, which is Cooperatives; farmers is 2.
 */
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Icon } from '../../../components/Icon';
import { SkeletonTiles } from '../../../components/Skeleton';
import { Screen, Section } from '../../../components/ui/Surface';
import { routes } from '../../../core/navigation/routes';
import { space } from '../../../core/theme/tokens';
import { useResponsive } from '../../../core/theme/useResponsive';
import {
  useNetworkStatus,
  useOfflineFarmerQueue,
} from '../../farmers/hooks/useOfflineFarmerQueue';
import { ActionCard, StatTile } from '../components/DashboardCards';
import { DashboardHeader } from '../components/DashboardHeader';
import { useDashboard } from '../hooks/useDashboard';

export function DashboardScreen() {
  const router = useRouter();
  const { columns } = useResponsive();
  const { data, isLoading, isRefetching, refresh } = useDashboard();
  const { pending, waiting, failed } = useOfflineFarmerQueue();
  const { isConnected } = useNetworkStatus();

  const land = data?.land ?? null;
  // Both gaps count as "needs a farm area": no farm record at all, and farm
  // records with no acreage. Either way the farmer cannot be scored.
  const needArea = land ? land.farmersWithoutArea + land.farmersWithoutFarms : 0;

  const outstanding = needArea + waiting.length + failed.length;

  return (
    <Screen onRefresh={refresh} refreshing={isRefetching} header={null}>
      <DashboardHeader />

      {/*
        ── What needs doing ──────────────────────────────────────────
        First, because it is the only part of this screen that is work
        rather than information. A farmer with no acreage cannot be
        credit-scored — land is the denominator of the production score —
        so it belongs here and not in a report.
      */}
      <Section
        title="Needs you"
        caption={
          outstanding === 0
            ? 'Nothing outstanding. Everything you have recorded is uploaded.'
            : undefined
        }
      >
        {isLoading && !data ? (
          <SkeletonTiles rows={1} perRow={columns} />
        ) : outstanding === 0 ? null : (
          <Grid columns={columns}>
            {needArea > 0 ? (
              <StatTile
                label="Need farm area"
                value={String(needArea)}
                caption="Cannot be scored"
                tone="attention"
                onPress={() => router.push(routes.farmersTab)}
                testID="tile-need-area"
              />
            ) : null}
            {waiting.length > 0 ? (
              <StatTile
                label="Waiting to upload"
                value={String(waiting.length)}
                caption={isConnected ? 'Uploading' : 'Waiting for signal'}
                tone="attention"
                onPress={() => router.push(routes.syncQueue)}
                testID="tile-waiting"
              />
            ) : null}
            {failed.length > 0 ? (
              <StatTile
                label="Failed to upload"
                value={String(failed.length)}
                caption="Open to retry"
                tone="problem"
                onPress={() => router.push(routes.syncQueue)}
                testID="tile-failed"
              />
            ) : null}
          </Grid>
        )}
      </Section>

      {/* ── What has been recorded ──────────────────────────────── */}
      <Section title="Your records">
        {isLoading && !data ? (
          <SkeletonTiles rows={1} perRow={columns} />
        ) : (
          <Grid columns={columns}>
            <StatTile
              label="Cooperatives"
              value={String(data?.cooperatives ?? 0)}
              onPress={() => router.push(routes.cooperativesTab)}
              testID="tile-cooperatives"
            />
            <StatTile
              label="Farmers"
              value={String(data?.farmers ?? 0)}
              onPress={() => router.push(routes.farmersTab)}
              testID="tile-farmers"
            />
            <StatTile
              label="Acres recorded"
              value={land ? String(land.totalLandAcres) : '—'}
              caption={
                land && land.farmCount > 0
                  ? `across ${land.farmCount} farm${land.farmCount === 1 ? '' : 's'}`
                  : undefined
              }
              testID="tile-land"
            />
          </Grid>
        )}
      </Section>

      {/* ── What you can start ──────────────────────────────────── */}
      <Section title="Start something">
        <Grid columns={columns}>
          <ActionCard
            icon={Icon.Cooperative}
            title="Add cooperative"
            onPress={() => router.push(routes.cooperativeCreate)}
          />
          <ActionCard
            icon={Icon.AddFarmer}
            title="Add farmer"
            onPress={() => router.push(routes.farmerAdd)}
          />
          {/*
            Both of these need a farmer chosen first, so they open the
            farmers list rather than a form with an empty subject. The
            Update Record hub then sits on the farmer.
          */}
          <ActionCard
            icon={Icon.Production}
            title="Update record"
            onPress={() => router.push(routes.farmersTab)}
          />
          <ActionCard
            icon={Icon.Delivery}
            title="Log delivery"
            onPress={() => router.push(routes.farmersTab)}
          />
          <ActionCard
            icon={Icon.Upload}
            title="Upload CSV"
            onPress={() => router.push(routes.farmerBulkUpload)}
          />
          <ActionCard
            icon={Icon.Sync}
            title={pending.length > 0 ? `Upload now (${pending.length})` : 'Upload now'}
            onPress={() => router.push(routes.syncQueue)}
          />
        </Grid>
      </Section>
    </Screen>
  );
}

/**
 * Wraps children into rows of `columns`.
 *
 * `flexWrap` with a percentage width would be shorter, but it cannot keep
 * the last row's items the same width as the rest when the count is not a
 * multiple of the column count — a single trailing tile stretches to the
 * full width and reads as a different kind of thing. This pads the last row
 * with invisible spacers instead.
 */
function Grid({ columns, children }: { columns: number; children: React.ReactNode }) {
  const items = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const rows: React.ReactNode[][] = [];
  for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));

  return (
    <View style={styles.grid}>
      {rows.map((row, i) => (
        <View key={i} style={styles.gridRow}>
          {row}
          {Array.from({ length: columns - row.length }).map((_, j) => (
            <View key={`pad-${j}`} style={styles.gridPad} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: space.sm },
  gridRow: { flexDirection: 'row', alignItems: 'stretch', gap: space.sm },
  gridPad: { flex: 1 },
});
