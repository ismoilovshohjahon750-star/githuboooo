package com.example.util

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray

class LauncherDockStorage(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun resolvePinnedPackages(installedApps: List<InstalledAppInfo>): List<String> {
        val installedPkgSet = installedApps.map { it.packageName }.toHashSet()
        val hasInitialized = prefs.getBoolean(KEY_INITIALIZED, false)

        if (!hasInitialized) {
            val defaults = pickInitialFourPackages(installedApps)
            savePinnedPackages(defaults)
            return defaults
        }

        val saved = loadRawPackages()
        val valid = saved.filter { it in installedPkgSet }.distinct().take(MAX_DOCK_APPS)
        if (valid.size != saved.size) {
            savePinnedPackages(valid)
        }
        return valid
    }

    fun savePinnedPackages(packages: List<String>) {
        val trimmed = packages.distinct().take(MAX_DOCK_APPS)
        val arr = JSONArray()
        trimmed.forEach { arr.put(it) }
        prefs.edit()
            .putBoolean(KEY_INITIALIZED, true)
            .putString(KEY_PINNED_PACKAGES, arr.toString())
            .apply()
    }

    private fun loadRawPackages(): List<String> {
        val raw = prefs.getString(KEY_PINNED_PACKAGES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val pkg = arr.optString(i).trim()
                    if (pkg.isNotEmpty()) add(pkg)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun pickInitialFourPackages(installedApps: List<InstalledAppInfo>): List<String> {
        if (installedApps.isEmpty()) return emptyList()

        val selected = LinkedHashSet<String>()

        fun pickMatching(vararg patterns: String) {
            if (selected.size >= MAX_DOCK_APPS) return
            for (p in patterns) {
                val match = installedApps.firstOrNull { app ->
                    app.packageName !in selected && (
                        app.packageName.equals(p, ignoreCase = true) ||
                            app.packageName.contains(p, ignoreCase = true) ||
                            app.label.contains(p, ignoreCase = true)
                        )
                }
                if (match != null) {
                    selected.add(match.packageName)
                    return
                }
            }
        }

        // 1. Brauzer (Chrome, Browser, Firefox...)
        pickMatching("com.android.chrome", "chrome", "browser", "firefox", "opera", "brauzer")
        // 2. Telegram
        pickMatching("org.telegram.messenger", "telegram")
        // 3. Fayllar (Files)
        pickMatching("documentsui", "nbu.files", "files", "filemanager", "fayl")
        // 4. Qo'shimcha mashhur ilova (YouTube, Camera, Gallery, Settings...)
        pickMatching("youtube", "camera", "gallery", "settings", "calculator")

        for (app in installedApps) {
            if (selected.size >= MAX_DOCK_APPS) break
            selected.add(app.packageName)
        }

        return selected.take(MAX_DOCK_APPS)
    }

    companion object {
        const val MAX_DOCK_APPS = 4
        private const val PREFS_NAME = "smartboard_launcher_dock_prefs"
        private const val KEY_INITIALIZED = "dock_initialized"
        private const val KEY_PINNED_PACKAGES = "pinned_dock_packages"
    }
}
