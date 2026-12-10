# LightTier Help

LightTier puts your home PC, work laptop and phone on one virtual LAN, so they behave as if they were plugged into the same router at home.

## Connect two devices

```mermaid
flowchart LR
  A[Home PC<br/>create a config] --> B[Start]
  B --> C[Work laptop<br/>same network name and password]
  C --> D[See each other]
```

1. Install LightTier on both devices.
2. Home PC: Config → New config, give it any name (for example "Home"), set a password, save, then Start.
3. Work laptop: create a config with the same network name and password, save, then Start.
4. If each device shows up in the other's list, you are connected.

## Words you will see

| Word | In plain terms |
| --- | --- |
| Network name | The house number; both sides must match |
| Network secret | The door key; both sides must match |
| Hostname | The name shown for this device, for example "Home desktop" |
| Virtual IP | An address you get when joining the network, usually 10.126.126.x unless changed |
| Peer | Another device that is already connected |
| Relay | The two devices are not directly connected; it works but may be slower |
| Home LAN range | The addresses your home router hands out, often 192.168.1.x |
| Subnet proxy | Lends your whole home LAN to the virtual network |
| Port forward | Moves one service onto a local port |
| Exit node | Sends traffic out through home, so sites see your home connection |

## Common setups

### 1. Home PC + work laptop

```mermaid
flowchart LR
  subgraph Home[HOME]
    PC[Home PC]
    NAS[Home NAS]
    Printer[Home printer]
  end
  subgraph Work[WORK]
    Laptop[Work laptop]
    Phone[Phone]
  end
  PC <-->|Virtual LAN<br/>like the same router at home| Laptop
  Phone <-->|Same network| PC
  NAS --- PC
  Printer --- PC
```

Use the same network name and password on both devices, start them, and the two can reach each other. To reach the NAS and printer from outside, see the next section.

### 2. Open home devices from outside (subnet proxy)

```mermaid
flowchart LR
  Laptop[Work laptop] <-->|Virtual LAN| HomePC[Always-on home PC<br/>with subnet proxy]
  HomePC --- NAS[Home NAS]
  HomePC --- Printer[Home printer]
  HomePC --- Cam[Home camera]
```

NAS boxes, printers and cameras usually cannot run LightTier, but they all sit on your home router. Lend the whole home LAN to the virtual network and other devices can reach them without per-device setup.

Do this on one device at home only:

1. Join the same network on the home PC and keep it on.
2. Config → Edit → Basic Settings → Subnet Proxy → Add Subnet Proxy.
3. Enter your home router's range, usually `192.168.1.0/24`. If unsure, check the PC's IPv4 address: 192.168.1.23 means the range is 192.168.1.0/24.
4. Save, stop the config and start it again.
5. From work, open the same home address, for example `192.168.1.10` for the NAS.

Notes:

- Only this one home device needs the setting. Other devices just join the same network.
- The Android built-in kernel does not support subnet proxy yet; set it up on a desktop or the remote agent.
- Still unreachable from outside? Check the home PC's firewall first, and try "System Forwarding" in Advanced Settings.

### 3. Use one home service (port forward)

```mermaid
flowchart LR
  App[App on the work laptop<br/>connects to 127.0.0.1:3389] --> PF[LightTier on the work laptop<br/>port forward]
  PF <-->|Virtual LAN| HomePC[Home PC<br/>10.126.126.2:3389]
```

Some apps only accept a local address, or you would rather not expose the whole home LAN. Add a port forward (sometimes called port mapping) on the device that needs the service; it moves that one port onto your machine.

Example: open Remote Desktop on the home PC from the work laptop.

1. Find the home PC's virtual IP in Monitor. Unless you changed the DHCP range it looks like `10.126.126.x`; this example uses `10.126.126.2`.
2. Work laptop: Config → Edit → Basic Settings → Port Forwarding → Add Port Forward.
3. Protocol TCP, bind address `127.0.0.1:3389`, destination `10.126.126.2:3389`.
4. Save, stop the config and start it again. Connect Remote Desktop to `127.0.0.1:3389` and you reach the home PC.

Notes:

- Bind to `127.0.0.1` to keep it local to this machine; use `0.0.0.0` only if other computers on the office LAN should use it too.
- The destination must be a virtual-network IP, not a home address like `192.168.1.x`. To reach home LAN devices, use subnet proxy.

### 4. Connect two homes (site to site)

```mermaid
flowchart LR
  subgraph H1[Your home]
    A[Always-on PC<br/>subnet proxy 192.168.1.0/24]
    N1[Your NAS]
  end
  subgraph H2[Parents' home]
    B[Always-on device<br/>subnet proxy 192.168.2.0/24]
    N2[Their NAS]
  end
  A <-->|Virtual LAN| B
  A --- N1
  B --- N2
```

If both homes should reach each other's LAN, enable subnet proxy on both sides, each with its own LAN range. Either home can then open the other's NAS, and no other device at either end needs LightTier.

If both routers use the same range (both 192.168.1.x), adding them as-is reports an overlap. Map one side to a different range, for example `192.168.1.0/24->10.0.0.0/24` on the parents' side, and use `10.0.0.x` addresses to reach that side.

### 5. Send traffic out through home (exit node)

```mermaid
flowchart LR
  Laptop[Work laptop] -->|All traffic goes home first| HomePC[Home PC<br/>exit node enabled]
  HomePC --> Net[Internet]
```

All internet traffic first goes to home and then out through your home connection, like going home first and then going out again. Sites see your home connection.

1. Home PC: Config → Edit → Advanced Settings → turn on "Enable Exit Node", save and restart.
2. Outside device: Basic Settings → Exit Nodes → Add Exit Node, enter the home PC's virtual IP, for example `10.126.126.2`.
3. Save and restart. You can list several; the first one is preferred.

Notes:

- Speed is limited by your home upload bandwidth. Video and large transfers can slow down noticeably.
- The home device must stay on. If it goes offline, the outside device loses internet.
- Traffic takes a detour through home, and programs on that device can see it.

### 6. Phone or tablet

```mermaid
flowchart LR
  Phone[Phone] <-->|Virtual LAN| PC[Home PC]
  PC --- NAS[Home NAS]
```

Install LightTier on the phone and use the same network name and password. Android asks for VPN permission the first time; allow it. If another VPN app is running, close it and start again.

## Which one to use

| Goal | Use | Where |
| --- | --- | --- |
| Reach every device at home from outside (NAS, printer, camera) | Subnet proxy | One always-on device at home |
| Move one service onto a local port | Port forward | The device that needs the service |
| Two homes or two offices reach each other | Subnet proxy on both sides | Each side, with its own LAN range |
| Send all traffic out through home | Exit node | Enable it at home, add its virtual IP outside |
| Just share files between a few PCs | One network is enough | Same network name and password everywhere |

## Settings and what to fill in

| Setting | When to use it | What to enter |
| --- | --- | --- |
| Hostname | To recognize this device in the list | For example "Home desktop" |
| Network name / secret | On every device that should connect | The same values |
| DHCP / virtual IP | Usually nothing to do | Automatic by default; set manually only for a fixed IP |
| Listen address | When peers cannot connect or you need a port | Keep the default; avoid port conflicts |
| Peer | When you know the other address and want a direct link | For example `tcp://1.2.3.4:11010` |
| Subnet proxy | To expose the whole home LAN | Your home range, for example `192.168.1.0/24`; if both sides match, map one, for example `192.168.1.0/24->10.0.0.0/24` |
| Manual routes | Advanced | Leave empty if unsure; these override routes learned from subnet proxies |
| Exit node | To send traffic out through a chosen device | That device's virtual IP; "Enable Exit Node" must be on there |
| Port forward | To move one service onto a local port | Bind `127.0.0.1:3389`, destination is a virtual-network IP such as `10.126.126.2:3389` |
| Security mode | Extra identity checks between nodes | Generate or paste keys as prompted |
| WireGuard | For official clients | Listen address and private key; the QR code is made in the official manager |
| Magic DNS | To use names instead of IPs | A suffix such as `home` |
| Machine ID | For the Web config server | From the system by default; change it only if you need a fixed identity |

## FAQ

**The two devices cannot see each other?** Check that the network name and password match. If one side shows "Relay", it works but may be slower. Then check the firewall and ports.

**Subnet proxy is on but home devices are still unreachable?** Make sure you entered your home router's range, not an office or another site's. Test the address from another PC at home. Check the home PC's firewall, then try "System Forwarding" in Advanced Settings. The Android built-in kernel does not support subnet proxy, so use an always-on PC instead.

**Port forward does not connect?** The destination must be a virtual-network IP (for example 10.126.126.x), not a home address like 192.168.1.x. The bind port must be free, and the protocol must match the service (TCP or UDP).

**Exit node makes the connection slow or drops it?** Speed follows the home upload bandwidth, so video and large transfers slow down. If the home device goes offline, outside devices lose internet. Turn the exit node off when you no longer need it.

**Both networks use the same range?** Map one side, for example `192.168.1.0/24->10.0.0.0/24`, and use the mapped `10.0.0.x` addresses to reach it.

**Start fails / port conflict?** Two configs on the same computer use the same port. Stop the conflicting instance or change the listen port.

**Kernel not installed / incompatible?** Open Settings → Kernel management to install or upgrade. Android and the remote agent use a built-in kernel.

**Android says the VPN was not attached?** Allow the VPN permission, close other VPN apps, then start again. Some systems also require background running permission.

**The Web config server stopped recognizing this device after I changed Machine ID?** That is normal: the server tells devices apart by Machine ID. Put the old value back, or bind it again as a new device.

---

If none of these helped, open an issue on GitHub with your OS version, kernel version and the steps you took.
