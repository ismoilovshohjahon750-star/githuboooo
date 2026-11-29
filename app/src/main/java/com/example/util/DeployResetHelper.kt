package com.example.util

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import java.io.File

object DeployResetHelper {
    private const val TAG = "DeployResetHelper"
    private const val META_PREFS = "smartboard_deploy_meta"
    private const val KEY_LAST_APK_UPDATE_TIME = "key_last_apk_update_time"
    private const val PREFS_CONFIG = "smartboard_86_prefs"
    private const val PREFS_ACCESS = "smartboard_access_control"
    private const val WEB_DB_FILE = "smartboard_web_db.json"

    @Volatile
    private var checkedThisProcess = false
    private val lock = Any()

    /**
     * Har yangi APK versiyasi/ōzgarışi deploy qilib ōrnatilganda eski mahalliy ma’lumotlarni tōliq tozalaş.
     * Oddiy qayta işga tuşirişlarda lastUpdateTime ōzgarmaydi, şuning uçun joriy ma’lumotlar saqlanib qoladi.
     */
    fun ensureCleanOnNewApkDeploy(context: Context) {
        if (checkedThisProcess) return
        synchronized(lock) {
            if (checkedThisProcess) return
            try {
                val appContext = context.applicationContext ?: context
                val currentUpdateTime = readApkLastUpdateTime(appContext)
                if (currentUpdateTime <= 0L) {
                    checkedThisProcess = true
                    return
                }

                val metaPrefs = appContext.getSharedPreferences(META_PREFS, Context.MODE_PRIVATE)
                val lastStoredTime = metaPrefs.getLong(KEY_LAST_APK_UPDATE_TIME, 0L)

                if (lastStoredTime > 0L && currentUpdateTime != lastStoredTime) {
                    Log.i(TAG, "Yangi APK deploy aniqlandi ($lastStoredTime -> $currentUpdateTime). Eski ma’lumotlar tozalanmoqda...")
                    wipeAllLocalData(appContext)
                }

                if (currentUpdateTime != lastStoredTime) {
                    metaPrefs.edit().putLong(KEY_LAST_APK_UPDATE_TIME, currentUpdateTime).commit()
                }
            } catch (e: Exception) {
                Log.w(TAG, "APK deploy holatini tekşirişda xatolik: ${e.message}")
            } finally {
                checkedThisProcess = true
            }
        }
    }

    /**
     * Markaziy Render serveri yangi deploy bōlganda doskadagi eski xonalar, ōqituvçilar va jurnallarni tozalaş.
     */
    fun wipeOperationalDataForServerReset(context: Context) {
        try {
            val appContext = context.applicationContext ?: context
            appContext.getSharedPreferences(PREFS_ACCESS, Context.MODE_PRIVATE).edit().clear().commit()
            deleteWebDbFile(appContext)
            Log.i(TAG, "Server yangi deploy bōlgani sababli eski operatsion ma’lumotlar tozalandi.")
        } catch (e: Exception) {
            Log.w(TAG, "Operatsion ma’lumotlarni tozalaşda xatolik: ${e.message}")
        }
    }

    fun wipeAllLocalData(context: Context) {
        try {
            val appContext = context.applicationContext ?: context
            appContext.getSharedPreferences(PREFS_CONFIG, Context.MODE_PRIVATE).edit().clear().commit()
            appContext.getSharedPreferences(PREFS_ACCESS, Context.MODE_PRIVATE).edit().clear().commit()
            deleteWebDbFile(appContext)
            Log.i(TAG, "Barcha eski mahalliy sozlamalar, jurnallar va baza tōliq ōçirildi.")
        } catch (e: Exception) {
            Log.w(TAG, "Mahalliy ma’lumotlarni tozalaşda xatolik: ${e.message}")
        }
    }

    private fun deleteWebDbFile(context: Context) {
        try {
            val dbFile = File(context.filesDir, WEB_DB_FILE)
            if (dbFile.exists()) {
                dbFile.delete()
            }
        } catch (_: Exception) {}
    }

    private fun readApkLastUpdateTime(context: Context): Long {
        return try {
            val pm = context.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(context.packageName, 0)
            }
            info.lastUpdateTime
        } catch (_: Exception) {
            0L
        }
    }
}
