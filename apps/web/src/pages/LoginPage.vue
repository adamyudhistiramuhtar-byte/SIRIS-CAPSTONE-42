<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Eye, EyeOff, AlertCircle } from 'lucide-vue-next';
import { apiClient, ApiClientError } from '../shared/api/client';
import { sessionRestoreUnavailable, sessionStore } from '../shared/session/session-context';
import { safeInternalRedirect } from '../shared/navigation/safe-redirect';
import type { AuthSessionResponse } from '@siris/contracts';

const route = useRoute();
const router = useRouter();

const username = ref('');
const password = ref('');
const showPassword = ref(false);
const errorMessage = ref(
  route.query.reason === 'session-expired'
    ? 'Sesi Anda berakhir. Silakan masuk kembali untuk melanjutkan.'
    : sessionRestoreUnavailable.value
      ? 'Sesi belum dapat diperiksa. Silakan masuk kembali saat server tersedia.'
      : '',
);
const isLoading = ref(false);

async function handleSubmit() {
  if (isLoading.value) return;
  errorMessage.value = '';

  if (!username.value.trim() || !password.value) {
    errorMessage.value = 'Nama pengguna dan kata sandi wajib diisi.';
    return;
  }

  isLoading.value = true;
  try {
    const response = await apiClient.post<AuthSessionResponse>(
      '/auth/login',
      { username: username.value.trim(), password: password.value },
      { responseFormat: 'envelope' },
    );
    password.value = '';
    const result = sessionStore.applyAuthResponse(response.data);
    if (!result.ok) throw new Error('Konteks akun UJI tidak valid.');
    await sessionStore.ensurePermissions();
    if (!sessionStore.state.accountId) {
      errorMessage.value = 'Sesi masuk tidak dapat dikonfirmasi. Silakan masuk kembali.';
      return;
    }
    await router.replace(safeInternalRedirect(router.currentRoute.value.query.redirect));
  } catch (error) {
    if (error instanceof ApiClientError && error.statusCode === 401) {
      // A failed account switch for the new credentials must not leave the prior
      // account context active in the browser.
      sessionStore.clearAccount();
      errorMessage.value = 'Nama pengguna atau kata sandi tidak sesuai.';
    } else {
      errorMessage.value = 'Login gagal. Periksa koneksi server dan konfigurasi UJI.';
      if (error instanceof ApiClientError) {
        if (error.code === 'INVALID_LOGIN_REQUEST') errorMessage.value = 'Periksa nama pengguna dan kata sandi yang diisi.';
        if (error.statusCode === 503) errorMessage.value = 'Autentikasi UJI belum diaktifkan atau belum siap pada server.';
        if (error.statusCode === 403) errorMessage.value = 'Permintaan masuk ditolak. Buka SIRIS dari alamat aplikasi yang diizinkan.';
      }
    }
  } finally {
    isLoading.value = false;
  }
}
</script>

<template>
  <div class="siris-login min-h-screen bg-siris-canvas flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8 text-sm text-siris-ink">
    <div class="sm:mx-auto sm:w-full sm:max-w-md text-center">
      <!-- Teks SIRIS murni tanpa logo -->
      <h1 class="text-3xl font-semibold tracking-tight text-siris-primary">
        SIRIS
      </h1>
      <p class="mt-1 text-base font-semibold text-siris-ink">
        Sistem Informasi Rekonsiliasi &amp; Inbound
      </p>
      <p class="mt-0.5 text-sm text-siris-muted">
        PT Harina Chemicals Industry - Capstone 42
      </p>
    </div>

    <div class="mt-6 sm:mx-auto sm:w-full sm:max-w-md">
      <!-- Kartu log on gaya SAP Horizon: sudut besar, bayangan lembut -->
      <div class="bg-siris-card py-8 px-6 shadow-md rounded-lg border border-siris-border sm:px-8">
        <h2 class="text-lg font-semibold text-siris-ink">
          Masuk
        </h2>
        <p class="mt-1 mb-5 text-sm text-siris-muted">
          Gunakan akun UJI Anda untuk melanjutkan.
        </p>

        <!-- Message Strip (Error) -->
        <div
          v-if="errorMessage"
          id="login-error"
          class="mb-4 p-3 rounded-md bg-siris-danger-bg border border-siris-danger flex items-start gap-2 text-sm text-siris-danger"
          role="alert"
        >
          <AlertCircle
            class="w-4 h-4 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{{ errorMessage }}</span>
        </div>

        <form
          class="space-y-4"
          :aria-busy="isLoading"
          @submit.prevent="handleSubmit"
        >
          <div>
            <label
              for="username"
              class="block text-sm text-siris-ink"
            >
              Nama pengguna
            </label>
            <input
              id="username"
              v-model="username"
              type="text"
              required
              maxlength="64"
              autocomplete="username"
              :aria-invalid="errorMessage ? 'true' : undefined"
              :aria-describedby="errorMessage ? 'login-error' : undefined"
              class="mt-1 block h-9 w-full px-3 text-sm text-siris-ink placeholder:text-siris-muted bg-siris-card border border-siris-border rounded-md hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary focus:border-siris-primary"
              placeholder="Masukkan username"
            >
          </div>

          <div>
            <label
              for="password"
              class="block text-sm text-siris-ink"
            >
              Kata sandi
            </label>
            <div class="mt-1 relative">
              <input
                id="password"
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                required
                maxlength="256"
                autocomplete="current-password"
                :aria-invalid="errorMessage ? 'true' : undefined"
                :aria-describedby="errorMessage ? 'login-error' : undefined"
                class="block h-9 w-full pl-3 pr-10 text-sm text-siris-ink placeholder:text-siris-muted bg-siris-card border border-siris-border rounded-md hover:border-siris-primary focus:outline-none focus:ring-2 focus:ring-siris-primary focus:border-siris-primary"
                placeholder="Masukkan kata sandi"
              >
              <button
                type="button"
                class="absolute inset-y-0 right-0 w-9 flex items-center justify-center text-siris-muted hover:text-siris-ink focus:outline-none focus:ring-2 focus:ring-siris-primary rounded-md"
                :aria-label="showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'"
                :aria-pressed="showPassword"
                @click="showPassword = !showPassword"
              >
                <EyeOff
                  v-if="showPassword"
                  class="h-4 w-4"
                  aria-hidden="true"
                />
                <Eye
                  v-else
                  class="h-4 w-4"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          <!-- Tombol Emphasized -->
          <div class="pt-2">
            <button
              type="submit"
              :disabled="isLoading"
              class="w-full flex justify-center items-center h-9 px-4 border border-transparent rounded-md text-sm font-semibold text-[var(--button-primary-fg)] bg-siris-primary hover:bg-siris-primary-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-siris-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <span v-if="isLoading">Memproses...</span>
              <span v-else>Masuk ke Aplikasi</span>
            </button>
          </div>
        </form>

        <div class="mt-6 pt-4 border-t border-siris-border text-center">
          <p class="text-sm text-siris-muted">
            Akses UJI menggunakan sesi server. Hubungi pengelola UJI untuk memperoleh akun.
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Font korporat SAP "72" dengan fallback sistem (sapFontFamily pada tema Horizon). */
.siris-login {
  font-family: '72', '72full', Arial, Helvetica, sans-serif;
}
</style>
