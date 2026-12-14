package com.plugin.vpnservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Bundle
import java.net.InetAddress
import java.util.Arrays

import app.tauri.plugin.JSObject

class TauriVpnService : VpnService() {
    companion object {
        @JvmField var triggerCallback: (String, JSObject) -> Unit = { _, _ -> }
        @JvmField var self: TauriVpnService? = null
        @JvmField var ipv4Addr: String? = null
        @JvmField var ipv4Addrs: Array<String> = emptyArray()
        @JvmField var routes: Array<String> = emptyArray()
        @JvmField var dns: String? = null

        const val IPV4_ADDR = "IPV4_ADDR"
        const val IPV4_ADDRS = "IPV4_ADDRS"
        const val ROUTES = "ROUTES"
        const val DNS = "DNS"
        const val DISALLOWED_APPLICATIONS = "DISALLOWED_APPLICATIONS"
        const val MTU = "MTU"

        // 前台服务常驻通知（VPN 数据面在应用进程内，后台需前台服务保活）
        const val FGS_CHANNEL_ID = "lighttier-vpn"
        const val FGS_NOTIFICATION_ID = 1
    }

    private lateinit var vpnInterface: ParcelFileDescriptor
    private var vpnActive: Boolean = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // 复用未销毁的服务实例时只会走 onStartCommand；必须在此恢复 self，
        // 否则插件侧 self?.onRevoke() 找不到实例，旧 VPN 无法撤销。
        self = this
        println("vpn on start command ${intent?.getExtras()} $intent")
        val args = intent?.getExtras()
        val addrsFromExtra = args?.getStringArray(IPV4_ADDRS)
        val singleAddr = args?.getString(IPV4_ADDR)
        // 系统在进程被杀后按 START_STICKY 以 null intent 重启：无配置可恢复。
        // 不带配置重建会产生一个「路由为空、前端不知情」的伪 VPN——直接停止并声明不再重启。
        // 任一地址参数存在即视为带配置（多地址优先，旧的单地址参数仍兼容）。
        if (singleAddr == null && (addrsFromExtra == null || addrsFromExtra.isEmpty())) {
            println("vpn restart without config, stop self")
            disconnect()
            return START_NOT_STICKY
        }
        ipv4Addrs = addrsFromExtra ?: listOfNotNull(singleAddr).toTypedArray()
        // 兼容字段：首地址
        ipv4Addr = singleAddr ?: ipv4Addrs.firstOrNull()
        routes = args?.getStringArray(ROUTES) ?: emptyArray()
        dns = args?.getString(DNS)

        if (this::vpnInterface.isInitialized) {
            runCatching { vpnInterface.close() }
            vpnActive = false
        }
        val created = try {
            createVpnInterface(args)
        } catch (e: Exception) {
            println("vpn create failed: $e")
            clearStatus()
            stopForeground(true)
            stopSelf()
            return START_NOT_STICKY
        }
        vpnInterface = created
        vpnActive = true
        println("vpn created ${vpnInterface.fd}")

        // 提升为前台服务（常驻通知）：否则应用退到后台后进程可能被冻结/回收，VPN 数据面断流
        startForegroundCompat()

        var event_data = JSObject()
        event_data.put("fd", vpnInterface.fd)
        triggerCallback("vpn_service_start", event_data)

        return START_STICKY
    }

    override fun onCreate() {
        super.onCreate()
        self = this
        println("vpn on create")
    }

    override fun onDestroy() {
        println("vpn on destroy")
        super.onDestroy()
        disconnect()
        self = null
    }

    override fun onRevoke() {
        println("vpn on revoke")
        super.onRevoke()
        disconnect()
    }

    @Suppress("DEPRECATION")
    private fun disconnect() {
        val hadActiveVpn = this::vpnInterface.isInitialized && vpnActive
        if (this::vpnInterface.isInitialized) {
            runCatching { vpnInterface.close() }
            vpnActive = false
        }
        if (hadActiveVpn) {
            triggerCallback("vpn_service_stop", JSObject())
        }
        clearStatus()
        // 撤销/停止后退出前台态并结束服务（常驻通知随之移除）；重复调用无害
        stopForeground(true)
        stopSelf()
    }

    private fun clearStatus() {
        ipv4Addr = null
        ipv4Addrs = emptyArray()
        routes = emptyArray()
        dns = null
    }

    /** 启动前台服务 + 常驻通知（Android 8+ 需通知渠道；14+ 需显式 specialUse 服务类型） */
    @Suppress("DEPRECATION")
    private fun startForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm != null && nm.getNotificationChannel(FGS_CHANNEL_ID) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(FGS_CHANNEL_ID, "VPN", NotificationManager.IMPORTANCE_LOW)
                )
            }
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, FGS_CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        val notification = builder
            .setContentTitle(getString(applicationInfo.labelRes))
            .setContentText("EasyTier VPN")
            .setSmallIcon(applicationInfo.icon)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                FGS_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(FGS_NOTIFICATION_ID, notification)
        }
    }

    private fun createVpnInterface(args: Bundle?): ParcelFileDescriptor {
        var builder = Builder()
                .setSession("LightTier")
                .setBlocking(false)
        
        var mtu = args?.getInt(MTU) ?: 1500
        // 多虚拟地址：优先用 ipv4Addrs，回退到旧的单地址参数
        val addresses: Array<String> = if (ipv4Addrs.isNotEmpty()) {
            ipv4Addrs
        } else {
            arrayOf(args?.getString(IPV4_ADDR) ?: "10.126.126.1/24")
        }
        var dns: String? = args?.getString(DNS)
        var routes = args?.getStringArray(ROUTES) ?: emptyArray()
        var disallowedApplications = args?.getStringArray(DISALLOWED_APPLICATIONS) ?: emptyArray()

        println("vpn create vpn interface. mtu: $mtu, ipv4Addrs: ${java.util.Arrays.toString(addresses)}, dns:" +
            "$dns, routes: ${java.util.Arrays.toString(routes)}," +
            "disallowedApplications:  ${java.util.Arrays.toString(disallowedApplications)}")

        for (ipv4Addr in addresses) {
            val ipParts = ipv4Addr.split("/")
            if (ipParts.size != 2) throw IllegalArgumentException("Invalid IP addr string")
            val prefix = ipParts[1].toIntOrNull() ?: throw IllegalArgumentException("Invalid IP prefix")
            builder.addAddress(ipParts[0], prefix)
        }
        builder.addAddress("fd00::1", 128)

        builder.setMtu(mtu)
        dns?.let { builder.addDnsServer(it) }

        for (route in routes) {
            val ipParts = route.split("/")
            if (ipParts.size != 2) throw IllegalArgumentException("Invalid route cidr string")
            val prefix = ipParts[1].toIntOrNull() ?: throw IllegalArgumentException("Invalid route prefix")
            builder.addRoute(ipParts[0], prefix)
        }
        
        for (app in disallowedApplications) {
            builder.addDisallowedApplication(app)
        }

        return builder.also {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                it.setMetered(false)
            }
        }
        .establish()
        ?: throw IllegalStateException("Failed to init VpnService")
    }
}
