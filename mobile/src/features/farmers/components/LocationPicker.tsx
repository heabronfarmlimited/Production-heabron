/**
 * `_LocationPicker` — extracted from add_farmer_view.dart /
 * edit_farmer_view.dart, where it was declared privately in both.
 *
 * Label `'Farm Location (GPS)'`, two decimal fields hinted `Latitude` and
 * `Longitude`, and a filled primary button that fills them from the device
 * GPS (`IconButton.filled(Icons.my_location)`).
 *
 * FIXED — the Dart fields had no validators and the controller sent `0.0` for
 * a blank coordinate, storing every unmapped farm at 0°N 0°E. Both fields are
 * validated against the Joi bounds (±90 / ±180) and omitted from the body when
 * blank; see `farmerFormSchema`.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppLoading } from '../../../components/AppLoading';
import { AppTextField } from '../../../components/AppTextField';
import { Icon } from '../../../components/Icon';
import { useLocation } from '../../../core/hooks/useLocation';
import { radius, space, theme } from '../../../core/theme/tokens';
import { fontWeights } from '../../../core/theme/typography';
import { staticType } from '../../../core/theme/useResponsive';

export interface LocationPickerProps {
  latitude: string;
  longitude: string;
  onChange: (coords: { latitude: string; longitude: string }) => void;
  latitudeError?: string;
  longitudeError?: string;
  title?: string;
  enabled?: boolean;
}

export function LocationPicker({
  latitude,
  longitude,
  onChange,
  latitudeError,
  longitudeError,
  title = 'Farm Location (GPS)',
  enabled = true,
}: LocationPickerProps) {
  const { fetchLocation, loading } = useLocation();

  const useCurrentLocation = async () => {
    const coords = await fetchLocation();
    if (!coords) return;
    onChange({
      latitude: String(coords.latitude),
      longitude: String(coords.longitude),
    });
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>

      

      <View style={styles.row}>
        <View style={styles.field}>
          <AppTextField
            hintText="Latitude"
            keyboardType="numbers-and-punctuation"
            value={latitude}
            onChangeText={(text) => onChange({ latitude: text, longitude })}
            error={latitudeError}
            enabled={enabled}
            testID="farm-latitude"
          />
        </View>

        <View style={styles.gap} />

        <View style={styles.field}>
          <AppTextField
            hintText="Longitude"
            keyboardType="numbers-and-punctuation"
            value={longitude}
            onChangeText={(text) => onChange({ latitude, longitude: text })}
            error={longitudeError}
            enabled={enabled}
            testID="farm-longitude"
          />
        </View>

        <View style={styles.gap} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Use my current location"
          accessibilityState={{ busy: loading, disabled: !enabled }}
          disabled={!enabled || loading}
          onPress={useCurrentLocation}
          style={({ pressed }) => [
            styles.locateButton,
            pressed && styles.locateButtonPressed,
            (!enabled || loading) && styles.locateButtonDisabled,
          ]}
          testID="farm-locate"
        >
          {loading ? (
            <AppLoading color={theme.textOnBrand} />
          ) : (
            <Icon.Locate size={22} color={theme.textOnBrand} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
  },
  title: {
    ...staticType('label'),
    fontFamily: fontWeights.medium,
    color: theme.text,
    marginBottom: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  field: {
    flex: 1,
  },
  gap: { width: space.md },
  /*
   * Square, and the same height as the two fields beside it.
   *
   * It used to be `r(52)` next to fields that are also 52 — correct only by
   * coincidence, since the two numbers lived in different files. It is
   * pinned to the shared field height now, and the radius is the shared
   * one rather than a 12 that matched nothing else on the form.
   */
  locateButton: {
    width: 52,
    height: 52,
    borderRadius: radius.sm,
    backgroundColor: theme.actionPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locateButtonPressed: { backgroundColor: theme.actionPrimaryPressed },
  locateButtonDisabled: { backgroundColor: theme.actionDisabled },
});
