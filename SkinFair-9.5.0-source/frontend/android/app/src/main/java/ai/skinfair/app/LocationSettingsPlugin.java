package ai.skinfair.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.api.ResolvableApiException;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;

/**
 * 10.3: when the phone's location (GPS) is switched off, show Android's own "Turn on location?" popup (one tap: OK),
 * the same one Google Maps shows. Without Google Play services it opens the Location settings page instead.
 */
@CapacitorPlugin(name = "LocationSettings")
public class LocationSettingsPlugin extends Plugin {
    private androidx.activity.result.ActivityResultLauncher<androidx.activity.result.IntentSenderRequest> launcher;
    private String pendingId;

    @Override
    public void load() {
        // registered while the activity is being created (Android requires that)
        launcher = getActivity().registerForActivityResult(new androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult(), r -> {
            PluginCall c = pendingId == null ? null : bridge.getSavedCall(pendingId);
            pendingId = null;
            if (c != null) {
                answer(c, isOn() || r.getResultCode() == Activity.RESULT_OK);
                bridge.releaseCall(c);
            }
        });
    }

    private boolean isOn() {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return false;
        try {
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception e) {
            return false;
        }
    }

    private void answer(PluginCall call, boolean on) {
        JSObject r = new JSObject();
        r.put("enabled", on);
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) {
        answer(call, isOn());
    }

    @PluginMethod
    public void ensureOn(PluginCall call) {
        if (isOn()) { answer(call, true); return; }
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 10000).build();
        LocationSettingsRequest s = new LocationSettingsRequest.Builder().addLocationRequest(req).setAlwaysShow(true).build();
        try {
            LocationServices.getSettingsClient(getActivity()).checkLocationSettings(s)
                .addOnSuccessListener(r -> answer(call, true))
                .addOnFailureListener(e -> {
                    if (e instanceof ResolvableApiException) {
                        try {
                            android.app.PendingIntent pi = ((ResolvableApiException) e).getResolution();
                            call.setKeepAlive(true);
                            bridge.saveCall(call);
                            pendingId = call.getCallbackId();
                            launcher.launch(new androidx.activity.result.IntentSenderRequest.Builder(pi).build());
                            return;
                        } catch (Exception ignored) { /* fall through to the settings page */ }
                    }
                    openSettings(call);
                });
        } catch (Exception e) {
            openSettings(call);
        }
    }

    private void openSettings(PluginCall call) {
        try {
            startActivityForResult(call, new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS), "onResolved");
        } catch (Exception e) {
            answer(call, false);
        }
    }

    @ActivityCallback
    private void onResolved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        answer(call, isOn() || result.getResultCode() == Activity.RESULT_OK);
    }
}
