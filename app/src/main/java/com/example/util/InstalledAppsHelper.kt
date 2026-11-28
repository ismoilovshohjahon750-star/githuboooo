package com.example.util

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.provider.Settings
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap

data class InstalledAppInfo(
    val label: String,
    val packageName: String,
    val activityName: String,
    val icon: ImageBitmap?,
    val isUserInstalled: Boolean
)

object InstalledAppsHelper {

    fun loadLaunchableApps(context: Context): List<InstalledAppInfo> {
        val pm = context.packageManager
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }

        val resolveList = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(
                    mainIntent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(mainIntent, 0)
            }
        } catch (_: Exception) {
            emptyList()
        }

        val seenComponents = HashSet<String>()
        val result = ArrayList<InstalledAppInfo>(resolveList.size)

        for (ri in resolveList) {
            val activityInfo = ri.activityInfo ?: continue
            val pkgName = activityInfo.packageName ?: continue
            val actName = activityInfo.name ?: continue

            if (pkgName == context.packageName) continue
            val componentKey = "$pkgName/$actName"
            if (!seenComponents.add(componentKey)) continue

            val label = try {
                ri.loadLabel(pm).toString().trim().ifBlank { pkgName }
            } catch (_: Exception) {
                pkgName
            }

            val appFlags = activityInfo.applicationInfo?.flags ?: 0
            val isSystem = (appFlags and ApplicationInfo.FLAG_SYSTEM) != 0
            val isUpdatedSystem = (appFlags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
            val isUserInstalled = !isSystem || isUpdatedSystem

            val iconBitmap = try {
                drawableToImageBitmap(ri.loadIcon(pm))
            } catch (_: Exception) {
                null
            }

            result.add(
                InstalledAppInfo(
                    label = label,
                    packageName = pkgName,
                    activityName = actName,
                    icon = iconBitmap,
                    isUserInstalled = isUserInstalled
                )
            )
        }

        return result.sortedWith(
            compareBy<InstalledAppInfo> { !it.isUserInstalled }
                .thenBy(String.CASE_INSENSITIVE_ORDER) { it.label }
        )
    }

    fun launchApp(context: Context, app: InstalledAppInfo): Boolean {
        return try {
            val component = ComponentName(app.packageName, app.activityName)
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_LAUNCHER)
                setComponent(component)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
                )
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                val fallbackIntent = context.packageManager.getLaunchIntentForPackage(app.packageName)?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (fallbackIntent != null) {
                    context.startActivity(fallbackIntent)
                    true
                } else {
                    false
                }
            } catch (_: Exception) {
                false
            }
        }
    }

    fun isDefaultHomeLauncher(context: Context): Boolean {
        return try {
            val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
            }
            val resolveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.resolveActivity(
                    homeIntent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
            }
            resolveInfo?.activityInfo?.packageName == context.packageName
        } catch (_: Exception) {
            false
        }
    }

    fun openHomeLauncherSettings(context: Context): Boolean {
        return try {
            val intent = Intent(Settings.ACTION_HOME_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                val intent = Intent(Settings.ACTION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private fun drawableToImageBitmap(drawable: Drawable, targetSizePx: Int = 128): ImageBitmap {
        if (drawable is BitmapDrawable && drawable.bitmap != null) {
            val bmp = drawable.bitmap
            if (bmp.width <= targetSizePx * 2 && bmp.height <= targetSizePx * 2) {
                return bmp.asImageBitmap()
            }
        }
        val width = drawable.intrinsicWidth.takeIf { it in 1..targetSizePx } ?: targetSizePx
        val height = drawable.intrinsicHeight.takeIf { it in 1..targetSizePx } ?: targetSizePx
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.draw(canvas)
        return bitmap.asImageBitmap()
    }
}
