package com.example.util

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebStorage
import com.example.model.AccessControlManager
import com.example.model.LessonSessionManager
import com.example.model.SmartBoardConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

object DeployResetHelper {
    private const val TAG = "DeployResetHelper"
    private const val META_PREFS = "smartboard_deploy_meta"
    private const val KEY_LAST_APK_UPDATE_TIME = "key_last_apk_update_time"
    private const val PREFS_CONFIG = "smartboard_86_prefs"
    private const val PREFS_ACCESS = "smartboard_access_control"
    private const val PREFS_WALLPAPER = "sam_wallpaper_prefs"
    private const val PREFS_LAUNCHER_DOCK = "smartboard_launcher_dock_prefs"
    private const val WEB_DB_FILE = "smartboard_web_db.json"

    // smartboard_86_prefs dagi saqlanadigan kalitlar (API, Admin va tarmoq ulanishi)
    private const val KEY_BOT_TOKEN = "key_bot_token"
    private const val KEY_BOT_USERNAME = "key_bot_username"
    private const val KEY_BOARD_ID = "key_board_id"
    private const val KEY_ADMIN_PIN = "key_admin_pin"
    private const val KEY_CONNECTION_MODE = "key_connection_mode"
    private const val KEY_SERVER_URL = "key_server_url"
    private const val KEY_LOCAL_WEB_SERVER_ENABLED = "key_local_web_server_enabled"
    private const val KEY_API_ENABLED = "key_api_enabled"
    private const val KEY_API_PORT = "key_api_port"
    private const val KEY_API_KEY = "key_api_key"
    private const val KEY_MASTER_ROLE_INITIALIZED = "key_master_role_initialized"
    private const val KEY_DEPLOY_EPOCH = "key_deploy_epoch"

    // smartboard_access_control dagi saqlanadigan IT Adminlar kaliti
    private const val KEY_IT_ADMINS = "key_it_admins_json"

    @Volatile
    private var checkedThisProcess = false
    private val lock = Any()

    /**
     * Har yangi APK versiyasi/ōzgarişi deploy qilib ōrnatilganda eski mahalliy ma’lumotlarni tōliq tozalaş.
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
     * API sozlamalari, Super Admin va IT Admin huquqlari tōliq saqlab qolinadi.
     */
    fun wipeOperationalDataForServerReset(context: Context) {
        wipeAllLocalData(context, preserveDisplayPreferences = true)
    }

    /**
     * Tizimdagi barcha operatsion ma’lumotlar, keşlar, vaqtinçalik fayllar va sessiyalarni haqiqatan tōliq ōçiriş.
     * Quyidagilar har doim saqlab qolinadi va ōçirilmaydi:
     * - API tizimi faolligi (apiEnabled), API port va API kalit (smartboard_86_prefs + smartboard_web_db.json)
     * - Super Admin (8453381252) va barcha tayinlangan IT Adminlar huquqlari (smartboard_access_control + smartboard_web_db.json)
     * - Admin PIN va asosiy ulaniş (Server/Bot) konfiguratsiyasi
     */
    fun wipeAllLocalData(context: Context, preserveDisplayPreferences: Boolean = false) {
        synchronized(lock) {
            try {
                val appContext = context.applicationContext ?: context

                // 1. AccessControlManager dan IT Adminlar rōyxatini oldindan olib qoliş
                val accessControl = AccessControlManager(appContext)
                accessControl.getItAdmins() // Default IT Admin mavjudligini kafolatlaş
                val accessPrefs = appContext.getSharedPreferences(PREFS_ACCESS, Context.MODE_PRIVATE)
                val preservedItAdminsJson = accessPrefs.getString(KEY_IT_ADMINS, null)

                // 2. smartboard_86_prefs dan API, Admin PIN va ulaniş parametrlarini olib qoliş
                val configPrefs = appContext.getSharedPreferences(PREFS_CONFIG, Context.MODE_PRIVATE)
                val preservedBotToken = configPrefs.getString(KEY_BOT_TOKEN, null)
                val preservedBotUsername = configPrefs.getString(KEY_BOT_USERNAME, null)
                val preservedBoardId = configPrefs.getString(KEY_BOARD_ID, null)
                val preservedAdminPin = configPrefs.getString(KEY_ADMIN_PIN, "1234") ?: "1234"
                val preservedMode = configPrefs.getString(KEY_CONNECTION_MODE, SmartBoardConfig.MODE_RENDER_SERVER)
                val preservedServerUrl = configPrefs.getString(KEY_SERVER_URL, null)
                val preservedLocalWebEnabled = configPrefs.getBoolean(KEY_LOCAL_WEB_SERVER_ENABLED, false)
                val preservedMasterInit = configPrefs.getBoolean(KEY_MASTER_ROLE_INITIALIZED, false)
                val preservedDeployEpoch = configPrefs.getString(KEY_DEPLOY_EPOCH, null)
                val preservedApiEnabled = configPrefs.getBoolean(KEY_API_ENABLED, true)
                val preservedApiPort = configPrefs.getInt(KEY_API_PORT, 3000).coerceIn(1024, 65535)
                val preservedApiKey = configPrefs.getString(KEY_API_KEY, null)?.trim().orEmpty()

                val preservedWallpaperUrl = if (preserveDisplayPreferences) configPrefs.getString("key_wallpaper_url", null) else null
                val preservedUseBuiltin = if (preserveDisplayPreferences) configPrefs.getBoolean("key_use_builtin_wallpaper", false) else null
                val preservedKeepAwake = if (preserveDisplayPreferences) configPrefs.getBoolean("key_keep_awake", true) else null

                // 3. Access Control bazasini tōliq tozalaş (xonalar, ōqituvçilar, jurnallar) va IT Adminlarni tiklaş
                accessPrefs.edit().clear().commit()
                if (!preservedItAdminsJson.isNullOrBlank()) {
                    accessPrefs.edit().putString(KEY_IT_ADMINS, preservedItAdminsJson).commit()
                } else {
                    accessControl.getItAdmins()
                }

                // 4. Config bazasini tozalaş va faqat saqlanadigan API/Admin/tarmoq parametrlarini qayta yoziş
                configPrefs.edit().clear().commit()
                configPrefs.edit().apply {
                    if (!preservedBotToken.isNullOrBlank()) putString(KEY_BOT_TOKEN, preservedBotToken)
                    if (!preservedBotUsername.isNullOrBlank()) putString(KEY_BOT_USERNAME, preservedBotUsername)
                    if (!preservedBoardId.isNullOrBlank()) putString(KEY_BOARD_ID, preservedBoardId)
                    putString(KEY_ADMIN_PIN, preservedAdminPin)
                    if (!preservedMode.isNullOrBlank()) putString(KEY_CONNECTION_MODE, preservedMode)
                    if (!preservedServerUrl.isNullOrBlank()) putString(KEY_SERVER_URL, preservedServerUrl)
                    putBoolean(KEY_LOCAL_WEB_SERVER_ENABLED, preservedLocalWebEnabled)
                    putBoolean(KEY_MASTER_ROLE_INITIALIZED, preservedMasterInit)
                    if (!preservedDeployEpoch.isNullOrBlank()) putString(KEY_DEPLOY_EPOCH, preservedDeployEpoch)
                    putBoolean(KEY_API_ENABLED, preservedApiEnabled)
                    putInt(KEY_API_PORT, preservedApiPort)
                    if (preservedApiKey.isNotBlank()) putString(KEY_API_KEY, preservedApiKey)
                    if (preserveDisplayPreferences) {
                        if (!preservedWallpaperUrl.isNullOrBlank()) putString("key_wallpaper_url", preservedWallpaperUrl)
                        if (preservedUseBuiltin != null) putBoolean("key_use_builtin_wallpaper", preservedUseBuiltin)
                        if (preservedKeepAwake != null) putBoolean("key_keep_awake", preservedKeepAwake)
                    }
                    commit()
                }

                // 5. Wallpaper va Launcher dock sozlamalarini tozalaş
                if (!preserveDisplayPreferences) {
                    appContext.getSharedPreferences(PREFS_WALLPAPER, Context.MODE_PRIVATE).edit().clear().commit()
                    appContext.getSharedPreferences(PREFS_LAUNCHER_DOCK, Context.MODE_PRIVATE).edit().clear().commit()
                    clearExtraSharedPreferences(appContext)
                }

                // 6. Veb-server JSON bazasida xonalar, ōqituvçilar va jurnallarni ōçiriş, API/SuperAdmin/ITAdmin ni saqlaş
                cleanWebDatabasePreservingApiAndAdmins(appContext, preservedApiKey)

                // 7. SQLite bazalar, keşlar, vaqtinçalik fayllar va WebView ma’lumotlarini ōçiriş
                if (!preserveDisplayPreferences) {
                    deleteAllDatabases(appContext)
                    clearFilesDirExceptWebDb(appContext)
                    clearWebViewDataSafe()
                }
                clearCacheDirectories(appContext)

                // 8. Joriy dars sessiyasini qulflangan bōş holatga qaytariş
                resetLiveSessionState()

                Log.i(TAG, "Barcha tizim ma’lumotlari va keşlar tozalandi (API, Super Admin va IT Admin huquqlari saqlandi).")
            } catch (e: Exception) {
                Log.w(TAG, "Mahalliy ma’lumotlarni tozalaşda xatolik: ${e.message}")
            }
        }
    }

    private fun resetLiveSessionState() {
        LessonSessionManager.isLocked.value = true
        LessonSessionManager.isPaused.value = false
        LessonSessionManager.activeSeconds.value = 45 * 60
        LessonSessionManager.sessionTotalSeconds.value = 45 * 60
        LessonSessionManager.teacherName.value = ""
        LessonSessionManager.currentRoomId.value = ""
    }

    private fun cleanWebDatabasePreservingApiAndAdmins(context: Context, preservedApiKey: String) {
        try {
            val dbFile = File(context.filesDir, WEB_DB_FILE)
            if (!dbFile.exists()) return
            val existing = try {
                JSONObject(dbFile.readText(Charsets.UTF_8))
            } catch (_: Exception) {
                JSONObject()
            }

            val clean = JSONObject()
            val sessionSecret = existing.optString("sessionSecret", "")
            if (sessionSecret.isNotBlank()) {
                clean.put("sessionSecret", sessionSecret)
            }
            val apiKey = existing.optString("apiKey", "").ifBlank { preservedApiKey }
            if (apiKey.isNotBlank()) {
                clean.put("apiKey", apiKey)
            }
            val superAdmin = existing.optJSONObject("superAdmin")
            if (superAdmin != null) {
                clean.put("superAdmin", superAdmin)
            }
            val itAdmins = existing.optJSONArray("itAdmins")
            if (itAdmins != null) {
                clean.put("itAdmins", itAdmins)
            }
            clean.put("teachers", JSONArray())
            clean.put("rooms", JSONArray())
            clean.put("logs", JSONArray())

            dbFile.writeText(clean.toString(2), Charsets.UTF_8)
        } catch (e: Exception) {
            Log.w(TAG, "Veb bazani tozalaşda xatolik: ${e.message}")
        }
    }

    private fun clearExtraSharedPreferences(context: Context) {
        try {
            val prefsDir = File(context.applicationInfo.dataDir, "shared_prefs")
            if (!prefsDir.exists() || !prefsDir.isDirectory) return
            val keepFiles = setOf(
                "$PREFS_CONFIG.xml",
                "$PREFS_ACCESS.xml",
                "$META_PREFS.xml"
            )
            prefsDir.listFiles()?.forEach { file ->
                if (file.name !in keepFiles) {
                    val prefName = file.name.removeSuffix(".xml")
                    try {
                        context.getSharedPreferences(prefName, Context.MODE_PRIVATE).edit().clear().commit()
                    } catch (_: Exception) {}
                    try {
                        file.delete()
                    } catch (_: Exception) {}
                }
            }
        } catch (_: Exception) {}
    }

    private fun deleteAllDatabases(context: Context) {
        try {
            context.databaseList()?.forEach { dbName ->
                try {
                    context.deleteDatabase(dbName)
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
    }

    private fun clearFilesDirExceptWebDb(context: Context) {
        try {
            val filesDir = context.filesDir ?: return
            filesDir.listFiles()?.forEach { entry ->
                if (entry.name != WEB_DB_FILE) {
                    deleteRecursively(entry)
                }
            }
        } catch (_: Exception) {}
    }

    private fun clearCacheDirectories(context: Context) {
        try {
            context.cacheDir?.let { dir ->
                dir.listFiles()?.forEach { deleteRecursively(it) }
            }
        } catch (_: Exception) {}
        try {
            context.codeCacheDir?.let { dir ->
                dir.listFiles()?.forEach { deleteRecursively(it) }
            }
        } catch (_: Exception) {}
        try {
            context.externalCacheDir?.let { dir ->
                dir.listFiles()?.forEach { deleteRecursively(it) }
            }
        } catch (_: Exception) {}
    }

    private fun clearWebViewDataSafe() {
        try {
            WebStorage.getInstance().deleteAllData()
        } catch (_: Throwable) {}
        try {
            CookieManager.getInstance().removeAllCookies(null)
            CookieManager.getInstance().flush()
        } catch (_: Throwable) {}
    }

    private fun deleteRecursively(target: File) {
        try {
            if (target.isDirectory) {
                target.listFiles()?.forEach { child -> deleteRecursively(child) }
            }
            target.delete()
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
