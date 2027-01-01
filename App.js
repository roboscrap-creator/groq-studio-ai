import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView,
  Modal, SafeAreaView, StatusBar, ActivityIndicator, Alert, KeyboardAvoidingView, Platform
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';

export default function App() {
  const [apiKey, setApiKey] = useState('');
  const [sysPrompt, setSysPrompt] = useState(
    'Você é um assistente de engenharia de software e pesquisa. Responda sempre em português de forma clara e direta.'
  );
  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [whisperModel, setWhisperModel] = useState('whisper-large-v3-turbo');
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [chunkFile, setChunkFile] = useState(null);
  const [status, setStatus] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [downloadsUri, setDownloadsUri] = useState('');
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloadsFiles, setDownloadsFiles] = useState([]);
  const [loadingDownloads, setLoadingDownloads] = useState(false);
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    (async () => {
      const savedKey = await AsyncStorage.getItem('groq_api_key');
      const savedSys = await AsyncStorage.getItem('groq_sys_prompt');
      const savedModel = await AsyncStorage.getItem('groq_model');
      const savedDlUri = await AsyncStorage.getItem('groq_downloads_uri');
      if (savedSys) setSysPrompt(savedSys);
      if (savedModel) setSelectedModel(savedModel);
      if (savedDlUri) setDownloadsUri(savedDlUri);
      if (savedKey) {
        setApiKey(savedKey);
        fetchModels(savedKey, savedModel);
      } else {
        setStatus('Toque em ⚙️ para colocar sua chave API da Groq.');
      }
    })();
  }, []);

  const fetchModels = async (keyToUse = apiKey, preferred = selectedModel) => {
    if (!keyToUse) return [];
    try {
      setStatus('Buscando modelos ativos...');
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${keyToUse.trim()}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const all = (data.data || []).map((m) => m.id);
      const w = all.find((id) => id.toLowerCase().includes('whisper'));
      if (w) setWhisperModel(w);
      const chatModels = all.filter((id) => {
        const l = id.toLowerCase();
        return !l.includes('whisper') && !l.includes('tts') && !l.includes('guard') && !l.includes('prompt-guard');
      });
      setModels(chatModels);
      if (preferred && chatModels.includes(preferred)) {
        setSelectedModel(preferred);
      } else if (chatModels.length > 0) {
        setSelectedModel(chatModels[0]);
        await AsyncStorage.setItem('groq_model', chatModels[0]);
      }
      setStatus('');
      return chatModels;
    } catch (e) {
      setStatus('Erro ao carregar modelos: ' + e.message);
      return [];
    }
  };

  const saveSettings = async () => {
    const cleanKey = apiKey.trim();
    await AsyncStorage.setItem('groq_api_key', cleanKey);
    await AsyncStorage.setItem('groq_sys_prompt', sysPrompt.trim());
    setSettingsOpen(false);
    await fetchModels(cleanKey, selectedModel);
  };
  const requestDownloadsAccess = async () => {
    try {
      if (Platform.OS !== 'android') {
        Alert.alert('Aviso', 'A leitura direta de pasta funciona no Android. Use o botão 📎.');
        return;
      }
      const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!perm.granted) return;
      setDownloadsUri(perm.directoryUri);
      await AsyncStorage.setItem('groq_downloads_uri', perm.directoryUri);
      await listDownloadsFolder(perm.directoryUri);
    } catch (err) {
      Alert.alert('Erro ao acessar pasta', err.message);
    }
  };

  const listDownloadsFolder = async (uriToUse = downloadsUri) => {
    if (!uriToUse) { await requestDownloadsAccess(); return; }
    setLoadingDownloads(true);
    try {
      const entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(uriToUse);
      const parsed = entries
        .map((uri) => {
          const decoded = decodeURIComponent(uri);
          const name = decoded.split('/').pop().split(':').pop() || 'arquivo';
          return { uri, name };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      setDownloadsFiles(parsed);
    } catch (err) {
      Alert.alert('Permissão expirada', 'Toque em "Trocar pasta" para liberar o Downloads novamente.');
    } finally {
      setLoadingDownloads(false);
    }
  };

  const openDownloadsModal = async () => {
    setDownloadsOpen(true);
    if (downloadsUri) await listDownloadsFolder(downloadsUri);
  };

  
  const CHUNK_SIZE = 20000;
  const loadTextWithChunks = (fileName, text) => {
    if (text.length <= CHUNK_SIZE) {
      setChunkFile(null);
      setAttachments((prev) => [...prev, { name: fileName, type: 'text', text }]);
      if (!inputText.trim()) {
        setInputText(`Analise o arquivo ${fileName} e resuma os pontos principais, bugs e estrutura.`);
      }
      setStatus(`${fileName} carregado (${text.length} caracteres).`);
      return;
    }
    const parts = [];
    for (let i = 0; i < text.length; i += CHUNK_SIZE) {
      parts.push(text.slice(i, i + CHUNK_SIZE));
    }
    setChunkFile({ name: fileName, parts, activeIndex: 0, totalChars: text.length });
    setAttachments([{ name: `${fileName} (Parte 1/${parts.length})`, type: 'text', text: parts[0] }]);
    setInputText(`Analise a Parte 1/${parts.length} do arquivo ${fileName} e resuma os pontos principais, bugs e estrutura.`);
    setStatus(`${fileName} dividido em ${parts.length} partes (${text.length} caracteres). Escolha abaixo:`);
  };

  const selectChunk = (index) => {
    if (!chunkFile) return;
    const partText = chunkFile.parts[index];
    const total = chunkFile.parts.length;
    setChunkFile((prev) => ({ ...prev, activeIndex: index }));
    setAttachments([{ name: `${chunkFile.name} (Parte ${index + 1}/${total})`, type: 'text', text: partText }]);
    setInputText(`Analise a Parte ${index + 1}/${total} do arquivo ${chunkFile.name} e resuma os pontos principais, bugs e estrutura.`);
    setStatus(`Parte ${index + 1}/${total} pronta para envio (${partText.length} caracteres).`);
  };

  const readFileFromDownloads = async (fileObj) => {
    try {
      setStatus(`Lendo ${fileObj.name}...`);
      setDownloadsOpen(false);
      if (/\.(mp3|wav|m4a|ogg|webm)$/i.test(fileObj.name)) {
        await transcribeAudioUri(fileObj.uri, fileObj.name, 'audio/m4a');
        return;
      }
      if (/\.(png|jpg|jpeg|webp)$/i.test(fileObj.name)) {
        const base64 = await FileSystem.StorageAccessFramework.readAsStringAsync(fileObj.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        setAttachments((prev) => [...prev, { name: fileObj.name, type: 'image', dataUrl: `data:image/jpeg;base64,${base64}` }]);
        setStatus(`Imagem carregada: ${fileObj.name}`);
        return;
      }
      const text = await FileSystem.StorageAccessFramework.readAsStringAsync(fileObj.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      loadTextWithChunks(fileObj.name, text);
    } catch (err) {
      setStatus('Erro ao ler arquivo: ' + err.message);
      Alert.alert('Erro ao ler arquivo', err.message);
    }
  };

  const pickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.length) return;
      const file = result.assets[0];
      const name = file.name || 'arquivo.txt';
      const mime = (file.mimeType || '').toLowerCase();
      if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|webm)$/i.test(name)) {
        await transcribeAudioUri(file.uri, name, mime || 'audio/m4a');
        return;
      }
      if (mime.startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(name)) {
        const base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
        setAttachments((prev) => [...prev, { name, type: 'image', dataUrl: `data:${mime || 'image/jpeg'};base64,${base64}` }]);
        setStatus(`Imagem anexada: ${name}`);
        return;
      }
      const text = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.UTF8 });
      loadTextWithChunks(name, text);
    } catch (err) {
      Alert.alert('Erro ao abrir arquivo', err.message);
    }
  };

  const pickImage = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images, base64: true, quality: 0.7,
      });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0];
      const name = asset.fileName || 'foto.jpg';
      setAttachments((prev) => [...prev, { name, type: 'image', dataUrl: `data:image/jpeg;base64,${asset.base64}` }]);
      setStatus(`Foto anexada: ${name}`);
    } catch (err) {
      Alert.alert('Erro na galeria', err.message);
    }
  };

  const transcribeAudioUri = async (uri, name = 'audio.m4a', type = 'audio/m4a') => {
    if (!apiKey) { setSettingsOpen(true); setStatus('Configure sua chave Groq antes de transcrever áudio.'); return; }
    setStatus(`Transcrevendo ${name}...`);
    try {
      const formData = new FormData();
      formData.append('file', { uri, name, type });
      formData.append('model', whisperModel);
      formData.append('language', 'pt');
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey.trim()}` }, body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
      if (data.text) setInputText((prev) => (prev ? `${prev} ${data.text.trim()}` : data.text.trim()));
      setStatus('');
    } catch (e) {
      setStatus('Erro ao transcrever áudio: ' + e.message);
    }
  };

  const toggleRecording = async () => {
    await pickDocument();
  };

  const callGroq = async (modelId, apiMessages) => {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({ model: modelId, messages: apiMessages, temperature: 0.5 }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data.choices?.[0]?.message?.content || '';
  };

  const sendMessage = async () => {
    if (isSending) return;
    const text = inputText.trim();
    if (!text && attachments.length === 0) return;
    if (!apiKey) { setSettingsOpen(true); setStatus('Cole sua chave API da Groq para começar.'); return; }
    setIsSending(true);
    const displayParts = [];
    if (text) displayParts.push(text);
    attachments.forEach((a) => displayParts.push(`[Arquivo: ${a.name}]`));
    let combined = text;
    attachments.filter((a) => a.type === 'text').forEach((a) => {
      combined += `\n\n--- Arquivo: ${a.name} ---\n${a.text}`;
    });
    const hasImage = attachments.some((a) => a.type === 'image');
    let finalContent = combined;
    if (hasImage) {
      finalContent = [];
      if (combined.trim()) finalContent.push({ type: 'text', text: combined });
      attachments.filter((a) => a.type === 'image').forEach((a) => finalContent.push({ type: 'image_url', image_url: { url: a.dataUrl } }));
    }
    const userMsg = { role: 'user', content: finalContent, display: displayParts.join('\n') };
    const nextMessages = [...messages, userMsg];
    setMessages([...nextMessages, { role: 'assistant', display: 'Pensando...', pending: true }]);
    setInputText('');
    setAttachments([]);
    const apiMessages = [{ role: 'system', content: sysPrompt }, ...nextMessages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, content: m.content }))];
    try {
      let modelToUse = selectedModel;
      if (!modelToUse) {
        const currentModels = await fetchModels(apiKey, '');
        modelToUse = currentModels[0] || '';
      }
      if (!modelToUse) throw new Error('Nenhum modelo ativo encontrado.');
      let reply;
      try {
        reply = await callGroq(modelToUse, apiMessages);
      } catch (err) {
        const refreshed = await fetchModels(apiKey, '');
        const alt = refreshed.find((m) => m !== modelToUse);
        if (!alt) throw err;
        setSelectedModel(alt);
        await AsyncStorage.setItem('groq_model', alt);
        reply = await callGroq(alt, apiMessages);
      }
      setMessages([...nextMessages, { role: 'assistant', content: reply, display: reply }]);
    } catch (err) {
      setMessages([...nextMessages, { role: 'error', display: 'Erro: ' + err.message }]);
    } finally {
      setIsSending(false);
    }
  };
  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#1a1a21" />
      <View style={styles.header}>
        <TouchableOpacity style={styles.iconBtn} onPress={() => { setMessages([]); setStatus(''); }}>
          <Text style={styles.iconText}>＋</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.modelBtn} onPress={() => setModelsOpen(true)}>
          <Text style={styles.modelBtnText} numberOfLines={1}>{selectedModel || 'Selecionar modelo'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={openDownloadsModal}>
          <Text style={styles.iconText}>📂</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={() => setSettingsOpen(true)}>
          <Text style={styles.iconText}>⚙️</Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollRef}
          style={styles.chat}
          contentContainerStyle={{ padding: 12, gap: 10 }}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {messages.map((m, idx) => (
            <View key={idx} style={[styles.msg, m.role === 'user' && styles.msgUser, m.role === 'assistant' && styles.msgAssistant, m.role === 'error' && styles.msgError]}>
              <Text selectable style={[styles.msgText, m.role === 'error' && { color: '#fca5a5' }]}>{m.display}</Text>
            </View>
          ))}
        </ScrollView>

        {!!status && <Text style={[styles.status, isRecording && { color: '#f87171' }]}>{status}</Text>}

        
        {chunkFile && chunkFile.parts.length > 1 && (
          <ScrollView horizontal style={{ maxHeight: 38, paddingHorizontal: 10, marginBottom: 4 }} contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
            {chunkFile.parts.map((_, idx) => {
              const active = idx === chunkFile.activeIndex;
              return (
                <TouchableOpacity
                  key={idx}
                  onPress={() => selectChunk(idx)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 10,
                    backgroundColor: active ? '#3b82f6' : '#24242e',
                    borderWidth: 1,
                    borderColor: active ? '#3b82f6' : '#2e2e3a',
                  }}
                >
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: active ? 'bold' : 'normal' }}>
                    Parte {idx + 1}/{chunkFile.parts.length}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              onPress={() => setChunkFile(null)}
              style={{ paddingHorizontal: 8, paddingVertical: 5 }}
            >
              <Text style={{ color: '#f87171', fontSize: 13 }}>✕ Fechar partes</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {attachments.length > 0 && (
          <ScrollView horizontal style={styles.attBar} contentContainerStyle={{ gap: 6 }}>
            {attachments.map((a, i) => (
              <View key={i} style={styles.attChip}>
                <Text style={styles.attText}>{a.name}</Text>
                <TouchableOpacity onPress={() => setAttachments((p) => p.filter((_, idx) => idx !== i))}>
                  <Text style={{ color: '#f87171', fontSize: 15, marginLeft: 6 }}>×</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        )}

        <View style={styles.composerWrap}>
          <View style={styles.composer}>
            <TextInput
              style={styles.input} value={inputText} onChangeText={setInputText}
              placeholder="Pergunte algo, grave áudio ou abra 📂 Downloads..." placeholderTextColor="#9ca3af" multiline
            />
            <View style={styles.composerActions}>
              <View style={styles.row}>
                <TouchableOpacity style={styles.iconBtn} onPress={pickDocument}><Text style={styles.iconText}>📎</Text></TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={pickImage}><Text style={styles.iconText}>🖼️</Text></TouchableOpacity>
              </View>
              <View style={styles.row}>
                <TouchableOpacity style={[styles.micBtn, isRecording && styles.micBtnActive]} onPress={toggleRecording}>
                  <Text style={{ fontSize: 16 }}>{isRecording ? '⏹' : '🎤'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.sendBtn} onPress={sendMessage} disabled={isSending}>
                  {isSending ? <ActivityIndicator color="#fff" size="small" /> : <Text style={{ color: '#fff', fontSize: 16, fontWeight: 'bold' }}>➜</Text>}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={downloadsOpen} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modal, { maxHeight: '80%' }]}>
            <Text style={styles.modalTitle}>Pasta Downloads</Text>
            {!downloadsUri ? (
              <View style={{ gap: 10 }}>
                <Text style={styles.label}>Autorize a pasta Downloads uma única vez para que o app leia seus arquivos direto de lá.</Text>
                <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={requestDownloadsAccess}>
                  <Text style={[styles.btnText, { color: '#fff', textAlign: 'center' }]}>Autorizar pasta Downloads</Text>
                </TouchableOpacity>
              </View>
            ) : loadingDownloads ? (
              <ActivityIndicator color="#3b82f6" style={{ marginVertical: 20 }} />
            ) : (
              <ScrollView style={{ marginVertical: 6 }}>
                {downloadsFiles.length === 0 ? (
                  <Text style={styles.label}>Nenhum arquivo encontrado na pasta selecionada.</Text>
                ) : (
                  downloadsFiles.map((f, idx) => (
                    <TouchableOpacity key={idx} style={styles.modelItem} onPress={() => readFileFromDownloads(f)}>
                      <Text style={styles.btnText} numberOfLines={1}>📄 {f.name}</Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            )}
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.btn} onPress={requestDownloadsAccess}><Text style={styles.btnText}>Trocar pasta</Text></TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={() => listDownloadsFolder(downloadsUri)}><Text style={styles.btnText}>Atualizar</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={() => setDownloadsOpen(false)}><Text style={[styles.btnText, { color: '#fff' }]}>Fechar</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={settingsOpen} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Configurações da Groq</Text>
            <Text style={styles.label}>Chave API (gsk_...)</Text>
            <TextInput style={styles.modalInput} value={apiKey} onChangeText={setApiKey} placeholder="gsk_..." placeholderTextColor="#6b7280" secureTextEntry />
            <Text style={styles.label}>Instrução do Sistema</Text>
            <TextInput style={[styles.modalInput, { height: 80, textAlignVertical: 'top' }]} value={sysPrompt} onChangeText={setSysPrompt} multiline />
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.btn} onPress={() => fetchModels(apiKey, selectedModel)}><Text style={styles.btnText}>Atualizar modelos</Text></TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={() => setSettingsOpen(false)}><Text style={styles.btnText}>Fechar</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={saveSettings}><Text style={[styles.btnText, { color: '#fff' }]}>Salvar</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={modelsOpen} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modal, { maxHeight: '75%' }]}>
            <Text style={styles.modalTitle}>Modelos ativos da sua conta</Text>
            <ScrollView style={{ marginVertical: 6 }}>
              {models.length === 0 ? (
                <Text style={styles.label}>Nenhum modelo carregado. Verifique sua chave em ⚙️.</Text>
              ) : (
                models.map((m) => (
                  <TouchableOpacity key={m} style={[styles.modelItem, m === selectedModel && styles.modelItemActive]}
                    onPress={async () => { setSelectedModel(m); await AsyncStorage.setItem('groq_model', m); setModelsOpen(false); }}>
                    <Text style={styles.btnText}>{m}</Text>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
            <TouchableOpacity style={[styles.btn, styles.btnPrimary]} onPress={() => setModelsOpen(false)}>
              <Text style={[styles.btnText, { color: '#fff', textAlign: 'center' }]}>Fechar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f12', paddingTop: 38, paddingBottom: 48 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 6, backgroundColor: '#1a1a21', borderBottomWidth: 1, borderBottomColor: '#2e2e3a', gap: 6 },
  iconBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  iconText: { color: '#f3f4f6', fontSize: 15 },
  modelBtn: { flex: 1, backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  modelBtnText: { color: '#f3f4f6', fontSize: 13 },
  chat: { flex: 1 },
  msg: { maxWidth: '90%', padding: 10, borderRadius: 14 },
  msgUser: { alignSelf: 'flex-end', backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', borderBottomRightRadius: 4 },
  msgAssistant: { alignSelf: 'flex-start', backgroundColor: 'transparent', paddingHorizontal: 4 },
  msgError: { alignSelf: 'flex-start', backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.35)' },
  msgText: { color: '#f3f4f6', fontSize: 14, lineHeight: 20 },
  status: { color: '#9ca3af', fontSize: 12, paddingHorizontal: 14, paddingBottom: 4 },
  attBar: { maxHeight: 40, paddingHorizontal: 12, marginBottom: 4 },
  attChip: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  attText: { color: '#f3f4f6', fontSize: 12 },
  composerWrap: { padding: 8, paddingTop: 2 },
  composer: { backgroundColor: '#1a1a21', borderWidth: 1, borderColor: '#2e2e3a', borderRadius: 22, paddingHorizontal: 12, paddingVertical: 8 },
  input: { color: '#f3f4f6', fontSize: 14, maxHeight: 110, minHeight: 34 },
  composerActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  micBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', alignItems: 'center', justifyContent: 'center' },
  micBtnActive: { backgroundColor: '#ef4444', borderColor: '#ef4444' },
  sendBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#3b82f6', alignItems: 'center', justifyContent: 'center' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: 16 },
  modal: { backgroundColor: '#1a1a21', borderWidth: 1, borderColor: '#2e2e3a', borderRadius: 16, padding: 16, gap: 10 },
  modalTitle: { color: '#f3f4f6', fontSize: 15, fontWeight: 'bold' },
  label: { color: '#9ca3af', fontSize: 13 },
  modalInput: { backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', borderRadius: 10, padding: 10, color: '#f3f4f6', fontSize: 14 },
  modalBtns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginTop: 6 },
  btn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a' },
  btnPrimary: { backgroundColor: '#3b82f6', borderColor: '#3b82f6' },
  btnText: { color: '#f3f4f6', fontSize: 13 },
  modelItem: { padding: 12, borderRadius: 10, backgroundColor: '#24242e', borderWidth: 1, borderColor: '#2e2e3a', marginBottom: 6 },
  modelItemActive: { borderColor: '#3b82f6', backgroundColor: 'rgba(59,130,246,0.18)' },
});
