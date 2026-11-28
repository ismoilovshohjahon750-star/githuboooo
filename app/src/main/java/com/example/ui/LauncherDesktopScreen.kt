package com.example.ui

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.ui.theme.PlusJakartaFontFamily
import com.example.util.InstalledAppInfo
import com.example.util.InstalledAppsHelper
import com.example.util.LauncherDockStorage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private enum class DragOrigin {
    NONE,
    DOCK,
    MORE_APPS
}

@Composable
fun LauncherDesktopScreen(
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val density = LocalDensity.current
    val dockStorage = remember(context) { LauncherDockStorage(context) }

    var installedApps by remember { mutableStateOf<List<InstalledAppInfo>>(emptyList()) }
    var pinnedPackages by remember { mutableStateOf<List<String>>(emptyList()) }
    var isLoadingApps by remember { mutableStateOf(true) }
    var refreshTrigger by remember { mutableIntStateOf(0) }
    var isMoreAppsOpen by remember { mutableStateOf(false) }
    var launchNotice by remember { mutableStateOf<String?>(null) }

    // Drag & Drop holati
    var draggingApp by remember { mutableStateOf<InstalledAppInfo?>(null) }
    var dragOrigin by remember { mutableStateOf(DragOrigin.NONE) }
    var draggingDockIndex by remember { mutableIntStateOf(-1) }
    var dragPointerInRoot by remember { mutableStateOf(Offset.Zero) }
    var rootTopLeftInRoot by remember { mutableStateOf(Offset.Zero) }
    var dockBoundsInRoot by remember { mutableStateOf(Rect.Zero) }
    var removeZoneBoundsInRoot by remember { mutableStateOf(Rect.Zero) }
    val slotBoundsInRoot = remember { mutableStateMapOf<Int, Rect>() }

    var currentTimeText by remember { mutableStateOf("") }
    var currentDateText by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        val timeFmt = SimpleDateFormat("H:mm", Locale.getDefault())
        while (true) {
            val now = Date()
            currentTimeText = timeFmt.format(now)
            currentDateText = formatReformedUzbekDate(now, withComma = false)
            delay(10_000L)
        }
    }

    LaunchedEffect(refreshTrigger) {
        isLoadingApps = installedApps.isEmpty()
        val loaded = withContext(Dispatchers.IO) {
            InstalledAppsHelper.loadLaunchableApps(context)
        }
        installedApps = loaded
        pinnedPackages = dockStorage.resolvePinnedPackages(loaded)
        isLoadingApps = false
    }

    DisposableEffect(context, lifecycleOwner) {
        val packageReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                refreshTrigger++
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addAction(Intent.ACTION_PACKAGE_REPLACED)
            addDataScheme("package")
        }
        ContextCompat.registerReceiver(
            context,
            packageReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        val lifecycleObserver = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                refreshTrigger++
            }
        }
        lifecycleOwner.lifecycle.addObserver(lifecycleObserver)

        onDispose {
            try {
                context.unregisterReceiver(packageReceiver)
            } catch (_: Exception) {}
            lifecycleOwner.lifecycle.removeObserver(lifecycleObserver)
        }
    }

    LaunchedEffect(launchNotice) {
        if (launchNotice != null) {
            delay(2500L)
            launchNotice = null
        }
    }

    BackHandler(enabled = isMoreAppsOpen) {
        isMoreAppsOpen = false
    }

    val pinnedApps by remember(installedApps, pinnedPackages) {
        derivedStateOf {
            pinnedPackages.mapNotNull { pkg ->
                installedApps.firstOrNull { it.packageName == pkg }
            }.take(LauncherDockStorage.MAX_DOCK_APPS)
        }
    }

    val moreApps by remember(installedApps, pinnedApps) {
        derivedStateOf {
            val pinnedSet = pinnedApps.map { it.packageName }.toHashSet()
            installedApps.filter { it.packageName !in pinnedSet }
        }
    }

    val removeUpThresholdPx = with(density) { 26.dp.toPx() }
    val dockHitSlopPx = with(density) { 28.dp.toPx() }
    val isHoveringRemoveZone = dragOrigin == DragOrigin.DOCK && draggingApp != null && (
        removeZoneBoundsInRoot.contains(dragPointerInRoot) ||
            (dockBoundsInRoot != Rect.Zero && dragPointerInRoot.y < dockBoundsInRoot.top - removeUpThresholdPx)
        )

    val hoveredDockSlot: Int = remember(
        dragOrigin,
        draggingApp,
        dragPointerInRoot,
        dockBoundsInRoot,
        pinnedApps.size
    ) {
        if (draggingApp == null || dockBoundsInRoot == Rect.Zero) return@remember -1
        val insideDock = dockBoundsInRoot.inflate(dockHitSlopPx).contains(dragPointerInRoot)
        if (!insideDock) return@remember -1

        val maxSlot = when (dragOrigin) {
            DragOrigin.MORE_APPS -> {
                if (pinnedApps.size < LauncherDockStorage.MAX_DOCK_APPS) pinnedApps.size else LauncherDockStorage.MAX_DOCK_APPS - 1
            }
            DragOrigin.DOCK -> (pinnedApps.size - 1).coerceAtLeast(0)
            DragOrigin.NONE -> -1
        }
        var bestSlot = -1
        var bestDist = Float.MAX_VALUE
        for (idx in 0..maxSlot) {
            val rect = slotBoundsInRoot[idx] ?: continue
            val d = abs(dragPointerInRoot.x - rect.center.x)
            if (d < bestDist) {
                bestDist = d
                bestSlot = idx
            }
        }
        bestSlot
    }

    fun clearDragState() {
        draggingApp = null
        dragOrigin = DragOrigin.NONE
        draggingDockIndex = -1
    }

    fun finishDrag() {
        val app = draggingApp ?: run {
            clearDragState()
            return
        }
        when (dragOrigin) {
            DragOrigin.DOCK -> {
                if (isHoveringRemoveZone) {
                    val updated = pinnedPackages.filterNot { it == app.packageName }
                    pinnedPackages = updated
                    dockStorage.savePinnedPackages(updated)
                } else if (hoveredDockSlot in pinnedApps.indices && draggingDockIndex in pinnedApps.indices && hoveredDockSlot != draggingDockIndex) {
                    val mutable = pinnedApps.map { it.packageName }.toMutableList()
                    val moved = mutable.removeAt(draggingDockIndex)
                    mutable.add(hoveredDockSlot.coerceIn(0, mutable.size), moved)
                    pinnedPackages = mutable
                    dockStorage.savePinnedPackages(mutable)
                }
            }
            DragOrigin.MORE_APPS -> {
                val insideDock = dockBoundsInRoot != Rect.Zero &&
                    dockBoundsInRoot.inflate(dockHitSlopPx).contains(dragPointerInRoot)
                if (insideDock) {
                    val mutable = pinnedApps.map { it.packageName }.filterNot { it == app.packageName }.toMutableList()
                    if (mutable.size < LauncherDockStorage.MAX_DOCK_APPS) {
                        val insertIdx = if (hoveredDockSlot in 0..mutable.size) hoveredDockSlot else mutable.size
                        mutable.add(insertIdx, app.packageName)
                    } else {
                        val replaceIdx = if (hoveredDockSlot in 0 until LauncherDockStorage.MAX_DOCK_APPS) {
                            hoveredDockSlot
                        } else {
                            LauncherDockStorage.MAX_DOCK_APPS - 1
                        }
                        mutable[replaceIdx] = app.packageName
                    }
                    pinnedPackages = mutable
                    dockStorage.savePinnedPackages(mutable)
                }
            }
            DragOrigin.NONE -> Unit
        }
        clearDragState()
    }

    fun launchAppSafe(app: InstalledAppInfo) {
        val ok = InstalledAppsHelper.launchApp(context, app)
        if (!ok) {
            launchNotice = "${app.label} ilovasini oçib bōlmadi"
        }
    }

    Box(
        modifier = modifier
            .fillMaxSize()
            .onGloballyPositioned { coords ->
                rootTopLeftInRoot = coords.positionInRoot()
            }
            .testTag("launcher_desktop_screen")
    ) {
        // 1. Tog' manzarasi va chuqurlik effektli soat (More Apps ochilganda xiralashadi)
        ScenicLauncherBackground(
            timeText = currentTimeText,
            dateText = currentDateText,
            modifier = Modifier
                .fillMaxSize()
                .then(if (isMoreAppsOpen) Modifier.blur(26.dp) else Modifier)
        )

        // 2. More Apps ekrani (Surat 1 uslubida)
        AnimatedVisibility(
            visible = isMoreAppsOpen,
            enter = fadeIn(),
            exit = fadeOut()
        ) {
            MoreAppsOverlay(
                apps = moreApps,
                draggingPackageName = if (dragOrigin == DragOrigin.MORE_APPS) draggingApp?.packageName else null,
                onAppClick = { app -> launchAppSafe(app) },
                onStartDragFromDrawer = { app, pointerRoot ->
                    draggingApp = app
                    dragOrigin = DragOrigin.MORE_APPS
                    draggingDockIndex = -1
                    dragPointerInRoot = pointerRoot
                },
                onDragMove = { delta ->
                    dragPointerInRoot += delta
                },
                onDragEnd = { finishDrag() },
                onDragCancel = { clearDragState() },
                onClose = { isMoreAppsOpen = false }
            )
        }

        // 3. Dockdan sudrab olib tashlash zonasi ("More Apps ga qaytarish")
        AnimatedVisibility(
            visible = dragOrigin == DragOrigin.DOCK && draggingApp != null,
            enter = fadeIn() + scaleIn(initialScale = 0.9f),
            exit = fadeOut() + scaleOut(targetScale = 0.9f),
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 124.dp)
        ) {
            Surface(
                color = if (isHoveringRemoveZone) {
                    Color(0xD9DC2626)
                } else {
                    Color(0xA61E293B)
                },
                shape = CircleShape,
                border = BorderStroke(
                    width = 1.dp,
                    color = if (isHoveringRemoveZone) Color(0xFFFCA5A5) else Color.White.copy(alpha = 0.28f)
                ),
                modifier = Modifier
                    .onGloballyPositioned { removeZoneBoundsInRoot = it.boundsInRoot() }
                    .testTag("dock_remove_drop_zone")
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.DeleteOutline,
                        contentDescription = "Dockdan olib taşlaş",
                        tint = Color.White,
                        modifier = Modifier.size(20.dp)
                    )
                    Text(
                        text = if (isHoveringRemoveZone) {
                            "Qōyib yuboring — More Apps ga qaytadi"
                        } else {
                            "Olib taşlaş uçun yuqoriga suring"
                        },
                        fontFamily = PlusJakartaFontFamily,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = Color.White
                    )
                }
            }
        }

        // 4. Xatolik xabari (agar ilova ochilmasa)
        if (launchNotice != null) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = 18.dp)
            ) {
                Surface(
                    color = Color(0xCC7F1D1D),
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.dp, Color(0xFFEF4444))
                ) {
                    Text(
                        text = launchNotice!!,
                        fontFamily = PlusJakartaFontFamily,
                        fontSize = 12.sp,
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                    )
                }
            }
        }

        // 5. Pastki shaffof Dock paneli (Surat 2 uslubida: 4 tagacha ilova + More Apps doira tugmasi)
        val showDock = !isMoreAppsOpen || dragOrigin == DragOrigin.MORE_APPS
        AnimatedVisibility(
            visible = showDock,
            enter = fadeIn() + slideInVertically { it / 2 },
            exit = fadeOut() + slideOutVertically { it / 2 },
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 18.dp, start = 20.dp, end = 20.dp)
        ) {
            Surface(
                color = Color.Transparent,
                shape = RoundedCornerShape(38.dp),
                border = BorderStroke(
                    width = 1.dp,
                    brush = Brush.verticalGradient(
                        colors = listOf(
                            Color.White.copy(alpha = 0.42f),
                            Color.White.copy(alpha = 0.14f)
                        )
                    )
                ),
                shadowElevation = 12.dp,
                modifier = Modifier
                    .onGloballyPositioned { dockBoundsInRoot = it.boundsInRoot() }
                    .background(
                        brush = Brush.verticalGradient(
                            colors = listOf(
                                Color(0x66CBD5E1),
                                Color(0x4D475569)
                            )
                        ),
                        shape = RoundedCornerShape(38.dp)
                    )
                    .testTag("launcher_floating_dock")
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(22.dp),
                    modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp)
                ) {
                    if (isLoadingApps) {
                        CircularProgressIndicator(
                            color = Color.White,
                            strokeWidth = 2.dp,
                            modifier = Modifier
                                .padding(horizontal = 16.dp, vertical = 8.dp)
                                .size(28.dp)
                        )
                    } else {
                        pinnedApps.forEachIndexed { index, app ->
                            val isDraggedSelf = dragOrigin == DragOrigin.DOCK && draggingDockIndex == index
                            val isTargetHighlight = (dragOrigin == DragOrigin.MORE_APPS || (dragOrigin == DragOrigin.DOCK && draggingDockIndex != index)) &&
                                hoveredDockSlot == index
                            DockPinnedAppItem(
                                app = app,
                                slotIndex = index,
                                isBeingDragged = isDraggedSelf,
                                isDropHighlighted = isTargetHighlight,
                                onBoundsChanged = { rect -> slotBoundsInRoot[index] = rect },
                                onClick = { launchAppSafe(app) },
                                onStartDrag = { pointerRoot ->
                                    draggingApp = app
                                    dragOrigin = DragOrigin.DOCK
                                    draggingDockIndex = index
                                    dragPointerInRoot = pointerRoot
                                },
                                onDragMove = { delta -> dragPointerInRoot += delta },
                                onDragEnd = { finishDrag() },
                                onDragCancel = { clearDragState() }
                            )
                        }

                        // Agar 4 tadan kam ilova bo'lsa va More Apps dan tortilayotgan bo'lsa bo'sh '+' slot ko'rinadi
                        if (pinnedApps.size < LauncherDockStorage.MAX_DOCK_APPS &&
                            (dragOrigin == DragOrigin.MORE_APPS || pinnedApps.isEmpty())
                        ) {
                            val openIdx = pinnedApps.size
                            val isHighlighted = dragOrigin == DragOrigin.MORE_APPS && hoveredDockSlot == openIdx
                            val scale by animateFloatAsState(
                                targetValue = if (isHighlighted) 1.16f else 1f,
                                label = "open_slot_scale"
                            )
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(52.dp)
                                    .scale(scale)
                                    .clip(CircleShape)
                                    .background(
                                        if (isHighlighted) Color.White.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.12f)
                                    )
                                    .border(
                                        width = 1.5.dp,
                                        color = if (isHighlighted) Color.White else Color.White.copy(alpha = 0.45f),
                                        shape = CircleShape
                                    )
                                    .onGloballyPositioned { slotBoundsInRoot[openIdx] = it.boundsInRoot() }
                                    .clickable(enabled = dragOrigin == DragOrigin.NONE) {
                                        isMoreAppsOpen = true
                                    }
                                    .testTag("dock_open_slot")
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Add,
                                    contentDescription = "Ilova qōşiş",
                                    tint = Color.White,
                                    modifier = Modifier.size(24.dp)
                                )
                            }
                        }
                    }

                    // Surat 2 dagi o'ng chekkadagi 4 nuqtali "More Apps" doira tugmasi
                    if (!isMoreAppsOpen) {
                        MoreAppsCircleButton(
                            onClick = { isMoreAppsOpen = true }
                        )
                    }
                }
            }
        }

        // 6. Barmoq ostida suzib yuruvchi drag ikonka qatlami
        val activeDragApp = draggingApp
        if (activeDragApp != null) {
            val iconHalfPx = with(density) { 32.dp.toPx() }
            val relX = (dragPointerInRoot.x - rootTopLeftInRoot.x - iconHalfPx).roundToInt()
            val relY = (dragPointerInRoot.y - rootTopLeftInRoot.y - iconHalfPx).roundToInt()

            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .offset { IntOffset(relX, relY) }
                    .size(64.dp)
                    .scale(1.18f)
                    .clip(RoundedCornerShape(16.dp))
                    .background(
                        if (isHoveringRemoveZone) Color(0x99DC2626) else Color(0x66FFFFFF)
                    )
                    .padding(6.dp)
            ) {
                if (activeDragApp.icon != null) {
                    Image(
                        bitmap = activeDragApp.icon,
                        contentDescription = activeDragApp.label,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(12.dp))
                    )
                } else {
                    Text(
                        text = activeDragApp.label.take(1).uppercase(),
                        fontFamily = PlusJakartaFontFamily,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color.White
                    )
                }
            }
        }
    }
}

@Composable
private fun DockPinnedAppItem(
    app: InstalledAppInfo,
    slotIndex: Int,
    isBeingDragged: Boolean,
    isDropHighlighted: Boolean,
    onBoundsChanged: (Rect) -> Unit,
    onClick: () -> Unit,
    onStartDrag: (Offset) -> Unit,
    onDragMove: (Offset) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit
) {
    val haptic = LocalHapticFeedback.current
    var itemTopLeftInRoot by remember { mutableStateOf(Offset.Zero) }
    val currentOnStart by rememberUpdatedState(onStartDrag)
    val currentOnMove by rememberUpdatedState(onDragMove)
    val currentOnEnd by rememberUpdatedState(onDragEnd)
    val currentOnCancel by rememberUpdatedState(onDragCancel)

    val targetScale by animateFloatAsState(
        targetValue = if (isDropHighlighted) 1.20f else 1f,
        label = "dock_slot_scale_$slotIndex"
    )

    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(52.dp)
            .minimumInteractiveComponentSize()
            .scale(targetScale)
            .alpha(if (isBeingDragged) 0.18f else 1f)
            .clip(RoundedCornerShape(14.dp))
            .then(
                if (isDropHighlighted) {
                    Modifier
                        .background(Color.White.copy(alpha = 0.22f))
                        .border(1.5.dp, Color.White.copy(alpha = 0.85f), RoundedCornerShape(14.dp))
                } else {
                    Modifier
                }
            )
            .clickable(enabled = !isBeingDragged, onClick = onClick)
            .onGloballyPositioned { coords ->
                itemTopLeftInRoot = coords.positionInRoot()
                onBoundsChanged(coords.boundsInRoot())
            }
            .pointerInput(app.packageName, slotIndex) {
                detectDragGesturesAfterLongPress(
                    onDragStart = { localOffset ->
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        currentOnStart(itemTopLeftInRoot + localOffset)
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        currentOnMove(dragAmount)
                    },
                    onDragEnd = { currentOnEnd() },
                    onDragCancel = { currentOnCancel() }
                )
            }
            .testTag("launcher_app_${app.packageName}")
    ) {
        if (app.icon != null) {
            Image(
                bitmap = app.icon,
                contentDescription = app.label,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(12.dp))
            )
        } else {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(Color.White.copy(alpha = 0.18f))
            ) {
                Text(
                    text = app.label.take(1).uppercase(),
                    fontFamily = PlusJakartaFontFamily,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color.White
                )
            }
        }
    }
}

@Composable
private fun MoreAppsCircleButton(
    onClick: () -> Unit
) {
    Surface(
        color = Color.White.copy(alpha = 0.92f),
        shape = CircleShape,
        modifier = Modifier
            .size(50.dp)
            .minimumInteractiveComponentSize()
            .clip(CircleShape)
            .clickable(onClick = onClick)
            .testTag("btn_dock_more_apps")
    ) {
        Column(
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.fillMaxSize()
        ) {
            val dotColor = Color(0xFF334155)
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .border(2.dp, dotColor, CircleShape)
                )
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .border(2.dp, dotColor, CircleShape)
                )
            }
            Spacer(modifier = Modifier.height(5.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .border(2.dp, dotColor, CircleShape)
                )
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .border(2.dp, dotColor, CircleShape)
                )
            }
        }
    }
}
