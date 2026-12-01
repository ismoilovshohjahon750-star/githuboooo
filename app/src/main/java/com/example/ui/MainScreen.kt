package com.example.ui

import android.app.Activity
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.viewmodel.BoardScreenMode
import com.example.viewmodel.SmartBoardViewModel

@Composable
fun MainScreen(
    boardViewModel: SmartBoardViewModel = viewModel()
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val uiState by boardViewModel.uiState.collectAsState()

    // Keep screen awake for 86" Smart Display (never sleeps during operation)
    DisposableEffect(Unit) {
        activity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            activity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    // Qulflangan holatda Kiosk immersiv rejim, ochiq launcher holatida navigatsiya panellari faol
    LaunchedEffect(uiState.isLocked) {
        activity?.let { act ->
            val window = act.window
            val insetsController = WindowCompat.getInsetsController(window, window.decorView)
            if (uiState.isLocked) {
                insetsController.hide(WindowInsetsCompat.Type.systemBars())
                insetsController.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            } else {
                insetsController.show(WindowInsetsCompat.Type.systemBars())
            }
        }

        if (uiState.isLocked) {
            boardViewModel.setScreenMode(BoardScreenMode.STANDBY_LOCK)
            boardViewModel.closeAdminPinDialog()
            boardViewModel.closeSettingsDialog()
        }
    }

    // Back tugmasi boshqaruvi:
    // Qulfda: chiqib ketish to'liq bloklanadi.
    // Ochiq launcherda: Doska -> Launcher, asosiy ekranda qoladi.
    BackHandler {
        if (!uiState.isLocked && uiState.currentMode == BoardScreenMode.WHITEBOARD_CANVAS) {
            boardViewModel.setScreenMode(BoardScreenMode.UNLOCKED_DESKTOP)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
    ) {
        if (uiState.isLocked) {
            // STANDBY / KIOSK LOCK SCREEN (Avvalgidek toza qulflangan ekran)
            StandbyLockScreen(
                state = uiState,
                onOpenAdminPin = {
                    boardViewModel.openAdminPinDialog()
                },
                onRequestRegisterViaBot = {
                    boardViewModel.requestBoardRegistrationViaBot()
                },
                onRegisterRoomDirectly = { roomName ->
                    boardViewModel.registerThisBoardAsRoom(roomName)
                }
            )
        } else {
            // UNLOCKED LESSON SESSION ACTIVE: Faqat toza Launcher ekrani
            when (uiState.currentMode) {
                BoardScreenMode.WHITEBOARD_CANVAS -> {
                    WhiteboardCanvas(
                        onCloseWhiteboard = {
                            boardViewModel.setScreenMode(BoardScreenMode.UNLOCKED_DESKTOP)
                        },
                        onLockBoard = {
                            boardViewModel.lockBoard()
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                }
                BoardScreenMode.UNLOCKED_DESKTOP, BoardScreenMode.STANDBY_LOCK -> {
                    LauncherDesktopScreen(
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }
        }

        // Admin / PIN Dialogs (Qulf ekranidagi sozlamalar uchun)
        if (uiState.showAdminPinDialog) {
            AdminPinDialog(
                correctPin = uiState.config.adminPin,
                onOpenSettings = {
                    boardViewModel.closeAdminPinDialog()
                    boardViewModel.openSettingsDialog()
                },
                onDismiss = {
                    boardViewModel.closeAdminPinDialog()
                }
            )
        }

        if (uiState.showSettingsDialog) {
            AdminSettingsDialog(
                currentConfig = uiState.config,
                teachers = uiState.teachers,
                itAdmins = uiState.itAdmins,
                accessLogs = uiState.accessLogs,
                rooms = uiState.rooms,
                androidId = uiState.androidId,
                macAddress = uiState.macAddress,
                apiServerStatusText = uiState.apiServerStatusText,
                localApiUrls = uiState.localApiUrls,
                onRegenerateApiKey = { boardViewModel.regenerateApiKey() },
                onAddRoom = { id, name -> boardViewModel.addRoom(id, name) },
                onRemoveRoom = { id -> boardViewModel.removeRoom(id) },
                onClearRooms = { boardViewModel.clearRooms() },
                onAddTeacher = { id, name -> boardViewModel.addTeacher(id, name) },
                onRemoveTeacher = { id -> boardViewModel.removeTeacher(id) },
                onAddItAdmin = { id, name -> boardViewModel.addItAdmin(id, name) },
                onRemoveItAdmin = { id -> boardViewModel.removeItAdmin(id) },
                onClearLogs = { boardViewModel.clearLogs() },
                onSaveConfig = { updated ->
                    boardViewModel.updateConfig(updated)
                },
                onTestToken = { token ->
                    boardViewModel.testTelegramToken(token)
                },
                onTestServer = { url ->
                    boardViewModel.testServerConnection(url)
                },
                onResetAllSystemData = {
                    boardViewModel.resetAllSystemData()
                },
                onDismiss = {
                    boardViewModel.closeSettingsDialog()
                }
            )
        }
    }
}
