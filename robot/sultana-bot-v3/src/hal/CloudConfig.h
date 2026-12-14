#pragma once

#include <Arduino.h>

/**
 * @file CloudConfig.h
 * @brief NVS-backed settings for reaching agents through a hosted bridge.
 *
 * A robot reaches its bridge one of two ways. On the same network, it
 * finds the bridge itself (BridgeDiscovery) and uses the token from
 * Provisioning. Or, with `enabled` set here, it connects out over the
 * internet to a hosted bridge ("Sultana cloud") and needs none of that:
 * only WiFi, and a key the hosted bridge gives it when someone pairs it.
 *
 * These settings are stored once, in their own `cloud_cfg` namespace, not
 * per WiFi network: the hosted bridge is the same wherever the robot is.
 *
 *  - `host`, `port`, `tls`: the hosted bridge. Chosen in the setup portal.
 *  - `device_id`, `key`: this robot's identity there. Written by pairing
 *    (CloudLink::pair); the key is valid for every bus in the account.
 *  - `bus`: the bus this robot follows. Robot state, not part of the
 *    credential: the dashboard can tell a connected robot to change it.
 */
namespace CloudConfig {

struct Config {
  bool enabled = false;   ///< Use the hosted bridge instead of one on this network.
  String host;            ///< Hosted bridge host name.
  uint16_t port = 443;    ///< Its port.
  bool tls = true;        ///< Over TLS. False only for a test bridge on the LAN.
  String device_id;       ///< This robot's device ID there; empty until paired.
  String key;             ///< This robot's key there; empty until paired.
  String bus;             ///< Bus to follow; empty for none.
};

/// The hosted bridge a robot uses unless told otherwise.
static constexpr const char* kDefaultHost = "sultanabridge.of.glass";

/// Read the stored settings, with defaults for anything never set.
void load(Config& out);

/**
 * Choose between the hosted bridge and one on this network, and which
 * hosted bridge. Pointing at a different host forgets the key, which
 * belongs to the old one.
 */
void setServer(bool enabled, const String& host, uint16_t port, bool tls);

/// Store what pairing handed over.
void setCredentials(const String& deviceId, const String& key, const String& bus);

/// Store the bus this robot follows.
void setBus(const String& bus);

/// Forget this robot's identity on the hosted bridge, so it pairs again.
void clearCredentials();

/// Wipe the whole `cloud_cfg` namespace.
void clear();

/**
 * Copy these settings, key included, to a second namespace, so that a robot
 * can be pointed at a test bridge and then put back as it was without
 * pairing again. Pointing it elsewhere forgets its key otherwise.
 */
void stash();

/// Put back what stash() copied, and forget the copy. False if there is none.
bool unstash();

/**
 * Split "https://host[:port]", "http://host:port" or a bare "host[:port]"
 * into its parts. A bare host means TLS on 443. Returns false if there is
 * no host or the port is out of range.
 */
bool parseUrl(const String& url, String& host, uint16_t& port, bool& tls);

}  // namespace CloudConfig
