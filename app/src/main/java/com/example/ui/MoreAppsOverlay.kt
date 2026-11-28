package com.example.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.PlusJakartaFontFamily
import com.example.util.InstalledAppInfo

@Composable
fun MoreAppsOverlay(
    apps: List<InstalledAppInfo>,
    draggingPackageName: String?,
    onAppClick: (InstalledAppInfo) -> Unit,
    onStartDragFromDrawer: (app: InstalledAppInfo, pointerRootOffset: Offset) -> Unit,
    onDragMove: (dragDelta: Offset) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isDragging = draggingPackageName != null

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Color(0x9E050912))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClose
            )
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 28.dp)
            .testTag("more_apps_overlay")
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier
                .fillMaxSize()
                .padding(top = 12.dp, bottom = 12.dp)
        ) {
            // Yuqori qator: faqat yopish tugmasi (o'ngdagi SAM Corp yozuvi olib tashlandi)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Start,
                modifier = Modifier.fillMaxWidth()
            ) {
                IconButton(
                    onClick = onClose,
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.08f))
                        .testTag("btn_close_more_apps")
                ) {
                    Icon(
                        imageVector = Icons.Default.KeyboardArrowDown,
                        contentDescription = "Ilovalar oynasini yopiş",
                        tint = Color.White.copy(alpha = 0.85f),
                        modifier = Modifier.size(24.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            // Ilovalar panjarasi (More Apps) - korporativ yozuv faqat oxirigacha scroll qilinganda chiqadi
            Box(
                contentAlignment = Alignment.TopCenter,
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                if (apps.isEmpty()) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                        modifier = Modifier.fillMaxSize()
                    ) {
                        Icon(
                            imageVector = Icons.Default.Apps,
                            contentDescription = "Boşqa ilovalar yōq",
                            tint = Color.White.copy(alpha = 0.45f),
                            modifier = Modifier.size(52.dp)
                        )
                        Spacer(modifier = Modifier.height(10.dp))
                        Text(
                            text = "Barça ilovalar pastki panelda joylaşgan",
                            fontFamily = PlusJakartaFontFamily,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Medium,
                            color = Color.White.copy(alpha = 0.85f),
                            textAlign = TextAlign.Center
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "Paneldan ilovani bosib turib yuqoriga suring — bu yerga qaytadi",
                            fontFamily = PlusJakartaFontFamily,
                            fontSize = 12.sp,
                            color = Color.White.copy(alpha = 0.55f),
                            textAlign = TextAlign.Center
                        )
                    }
                } else {
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(minSize = 114.dp),
                        contentPadding = PaddingValues(top = 8.dp, bottom = 32.dp),
                        horizontalArrangement = Arrangement.spacedBy(18.dp),
                        verticalArrangement = Arrangement.spacedBy(22.dp),
                        userScrollEnabled = !isDragging,
                        modifier = Modifier
                            .widthIn(max = 1040.dp)
                            .fillMaxSize()
                            .testTag("more_apps_grid")
                    ) {
                        items(
                            items = apps,
                            key = { "${it.packageName}/${it.activityName}" }
                        ) { app ->
                            MoreAppsDraggableTile(
                                app = app,
                                isBeingDragged = draggingPackageName == app.packageName,
                                dimForOtherDrag = isDragging && draggingPackageName != app.packageName,
                                onClick = { onAppClick(app) },
                                onStartDrag = onStartDragFromDrawer,
                                onDragMove = onDragMove,
                                onDragEnd = onDragEnd,
                                onDragCancel = onDragCancel
                            )
                        }

                        // Ilovalar ro'yxatining eng oxirida (pastga scroll qilganda) chiqadigan yozuv
                        item(
                            key = "more_apps_footer",
                            span = { GridItemSpan(maxLineSpan) }
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(top = 24.dp, bottom = 20.dp)
                            ) {
                                Text(
                                    text = "SAM Corp korporativ yeçimlari",
                                    fontFamily = PlusJakartaFontFamily,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = Color.White.copy(alpha = 0.88f),
                                    textAlign = TextAlign.Center
                                )
                                Spacer(modifier = Modifier.height(2.dp))
                                Text(
                                    text = "Barça huquqlar himoyalangan",
                                    fontFamily = PlusJakartaFontFamily,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Normal,
                                    color = Color.White.copy(alpha = 0.48f),
                                    textAlign = TextAlign.Center
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MoreAppsDraggableTile(
    app: InstalledAppInfo,
    isBeingDragged: Boolean,
    dimForOtherDrag: Boolean,
    onClick: () -> Unit,
    onStartDrag: (InstalledAppInfo, Offset) -> Unit,
    onDragMove: (Offset) -> Unit,
    onDragEnd: () -> Unit,
    onDragCancel: () -> Unit
) {
    val haptic = LocalHapticFeedback.current
    var itemTopLeftInRoot by remember { mutableStateOf(Offset.Zero) }
    val currentApp by rememberUpdatedState(app)
    val currentOnStart by rememberUpdatedState(onStartDrag)
    val currentOnMove by rememberUpdatedState(onDragMove)
    val currentOnEnd by rememberUpdatedState(onDragEnd)
    val currentOnCancel by rememberUpdatedState(onDragCancel)

    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .fillMaxWidth()
            .minimumInteractiveComponentSize()
            .alpha(
                when {
                    isBeingDragged -> 0.20f
                    dimForOtherDrag -> 0.45f
                    else -> 1f
                }
            )
            .clip(RoundedCornerShape(16.dp))
            .clickable(enabled = !isBeingDragged, onClick = onClick)
            .onGloballyPositioned { coords ->
                itemTopLeftInRoot = coords.positionInRoot()
            }
            .pointerInput(app.packageName) {
                detectDragGesturesAfterLongPress(
                    onDragStart = { localOffset ->
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        currentOnStart(currentApp, itemTopLeftInRoot + localOffset)
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        currentOnMove(dragAmount)
                    },
                    onDragEnd = {
                        currentOnEnd()
                    },
                    onDragCancel = {
                        currentOnCancel()
                    }
                )
            }
            .padding(vertical = 8.dp, horizontal = 4.dp)
            .testTag("more_app_${app.packageName}")
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.size(56.dp)
        ) {
            if (app.icon != null) {
                Image(
                    bitmap = app.icon,
                    contentDescription = app.label,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .size(52.dp)
                        .clip(RoundedCornerShape(13.dp))
                )
            } else {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(52.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.16f))
                ) {
                    Text(
                        text = app.label.take(1).uppercase(),
                        fontFamily = PlusJakartaFontFamily,
                        fontSize = 21.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color.White
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))

        Text(
            text = app.label,
            fontFamily = PlusJakartaFontFamily,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            color = Color.White.copy(alpha = 0.92f),
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
