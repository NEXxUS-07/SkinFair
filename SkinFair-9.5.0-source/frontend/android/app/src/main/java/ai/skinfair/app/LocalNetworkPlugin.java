package ai.skinfair.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.RouteInfo;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * The phone's own local network addresses, so the app can look for the clinic computer on the network the phone is
 * really on: home or clinic Wi-Fi, the laptop's hotspot, or this phone's own hotspot (the laptop joined the phone).
 * Returns {addresses: [{name, address, prefix}], gateways: ["192.168.1.1", ...]}. Nothing leaves the phone.
 */
@CapacitorPlugin(name = "LocalNetwork")
public class LocalNetworkPlugin extends Plugin {
    @PluginMethod
    public void addresses(PluginCall call) {
        JSArray list = new JSArray();
        Set<String> gateways = new LinkedHashSet<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    JSObject o = new JSObject();
                    o.put("name", ni.getName());
                    o.put("address", a.getHostAddress());
                    o.put("prefix", ia.getNetworkPrefixLength());
                    list.put(o);
                }
            }
        } catch (Exception ignored) { /* keep what was found */ }
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                for (Network n : cm.getAllNetworks()) {
                    LinkProperties lp = cm.getLinkProperties(n);
                    if (lp == null) continue;
                    for (RouteInfo r : lp.getRoutes()) {
                        InetAddress g = r.getGateway();
                        if (g instanceof Inet4Address && g.isSiteLocalAddress()) gateways.add(g.getHostAddress());
                    }
                    for (LinkAddress la : lp.getLinkAddresses()) {
                        InetAddress a = la.getAddress();
                        if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                            JSObject o = new JSObject();
                            o.put("name", lp.getInterfaceName());
                            o.put("address", a.getHostAddress());
                            o.put("prefix", la.getPrefixLength());
                            list.put(o);
                        }
                    }
                }
            }
        } catch (Exception ignored) { /* no permission or no network */ }
        JSObject ret = new JSObject();
        ret.put("addresses", list);
        ret.put("gateways", new JSArray(gateways));
        call.resolve(ret);
    }
}
